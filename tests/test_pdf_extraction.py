"""Synthetic PDF page coverage, optional local OCR and incremental retry regressions."""

from __future__ import annotations

import subprocess
from pathlib import PurePosixPath

import pymupdf
import pytest
import yaml
from conftest import approve

from research_vault import sources
from research_vault.config import Config
from research_vault.recipes import stage_recipe
from research_vault.storage import VaultError

NATIVE = "Native scientific evidence with stated assumptions."
RECOGNIZED = "Recognized scientific evidence from a scanned page."


def make_pdf(path, kinds):
    """Rasterize synthetic text to create genuine image-only pages, without OCR."""
    with pymupdf.open() as document:
        for kind in kinds:
            page = document.new_page(width=300, height=200)
            if kind == "scan":
                with pymupdf.open() as raster:
                    original = raster.new_page(width=300, height=200)
                    original.insert_text((10, 50), RECOGNIZED, fontsize=8)
                    page.insert_image(page.rect, stream=original.get_pixmap().tobytes("png"))
            elif kind != "blank":
                page.insert_text((10, 50), NATIVE if kind == "text" else kind, fontsize=8)
        document.save(path)
    return path


def enable_ocr(pipeline):
    pipeline.config.data["ocr"] = {"enabled": True}


def test_mixed_native_scanned_and_blank_pages_preserve_native_content(tmp_path, monkeypatch):
    path = make_pdf(tmp_path / "mixed.pdf", ["text", "scan", "blank"])
    monkeypatch.setattr(sources, "ocr_page", lambda *a: pytest.fail("OCR is disabled"))
    pages = sources.pdf(path, "PDF00001")
    assert [p["extraction_status"] for p in pages] == ["text", "unprocessed", "unprocessed"]
    assert [p["locator"] for p in pages] == ["page 1", "page 2", "page 3"]
    assert all(p["source"] == "PDF00001" for p in pages)
    assert NATIVE in pages[0]["text"]
    assert not sources.extraction_complete(pages)
    assert sources.usable_pages(pages) == pages[:1]


def test_fully_scanned_pdf_uses_ocr_per_page(tmp_path, monkeypatch):
    path = make_pdf(tmp_path / "scanned.pdf", ["scan", "scan"])
    calls = []

    def recognize(page, settings):
        calls.append(page.number)
        return RECOGNIZED

    monkeypatch.setattr(sources, "ocr_page", recognize)
    pages = sources.pdf(path, "SCAN0001", {"enabled": True})
    assert calls == [0, 1]
    assert sources.extraction_complete(pages)
    assert all(p["extraction_status"] == "ocr" for p in pages)
    assert all("recognition errors" in " ".join(p["extraction_warnings"]) for p in pages)


def test_mixed_pdf_ocr_only_runs_on_deficient_pages_and_blank_stays_unread(tmp_path, monkeypatch):
    path = make_pdf(tmp_path / "mixed-ocr.pdf", ["text", "scan", "blank"])
    calls = []

    def recognize(page, settings):
        calls.append(page.number)
        return RECOGNIZED if page.number == 1 else ""

    monkeypatch.setattr(sources, "ocr_page", recognize)
    pages = sources.pdf(path, "PDF00001", {"enabled": True})
    assert calls == [1, 2]
    assert [p["extraction_status"] for p in pages] == ["text", "ocr", "unprocessed"]
    assert sources.page_coverage(pages)[2]["incomplete"]
    assert "OCR returned insufficient text" in pages[2]["reason"]


@pytest.mark.parametrize("failure", ["missing", "timeout", "exit", "empty", "sparse"])
def test_ocr_failure_retains_other_pages_and_sparse_native_text(tmp_path, monkeypatch, failure):
    path = make_pdf(tmp_path / "failure.pdf", ["text", "scan", "42"])

    def recognize(*args):
        if failure == "missing":
            raise FileNotFoundError("Tesseract unavailable")
        if failure == "timeout":
            raise subprocess.TimeoutExpired("tesseract", 1)
        if failure == "exit":
            raise subprocess.CalledProcessError(1, "tesseract")
        return "7" if failure == "sparse" else ""

    monkeypatch.setattr(sources, "ocr_page", recognize)
    pages = sources.pdf(path, "PDF00001", {"enabled": True})
    assert pages[0]["extraction_status"] == "text" and not pages[0]["incomplete"]
    assert NATIVE in pages[0]["text"]
    assert pages[1]["incomplete"] and pages[2]["incomplete"]
    assert "42" in pages[2]["text"]
    assert "page 2" in sources.coverage_error(pages)
    assert not sources.extraction_complete(pages)


def test_native_page_error_is_isolated_and_can_use_ocr(tmp_path, monkeypatch):
    path = make_pdf(tmp_path / "page-error.pdf", ["text", "scan", "text"])
    original = pymupdf.Page.get_text

    def fail_one(page, *args, **kwargs):
        if page.number == 1:
            raise RuntimeError("Damaged page text")
        return original(page, *args, **kwargs)

    monkeypatch.setattr(pymupdf.Page, "get_text", fail_one)
    pages = sources.pdf(path, "PDF00001")
    assert [p["extraction_status"] for p in pages] == ["text", "unprocessed", "text"]
    assert "Damaged page text" in pages[1]["reason"]
    monkeypatch.setattr(sources, "ocr_page", lambda *a: RECOGNIZED)
    assert sources.extraction_complete(sources.pdf(path, "PDF00001", {"enabled": True}))


def test_threshold_is_configurable_and_native_pages_do_not_invoke_ocr(tmp_path, monkeypatch):
    path = make_pdf(tmp_path / "sparse.pdf", ["42"])
    monkeypatch.setattr(sources, "ocr_page", lambda *a: pytest.fail("Sufficient native text"))
    pages = sources.pdf(path, "PDF00001", {"enabled": True, "min_text_chars": 2})
    assert sources.extraction_complete(pages)
    assert pages[0]["extraction_status"] == "text"


NOTICE = "Publisher is collaborating with an archive to digitize and extend access."


def scanned_page(document, *, notice=False, searchable=False, figure=False):
    """A raster page; optionally under a native notice, with an invisible text layer, or
    as a digital page whose figure leaves room for native body text."""
    page = document.new_page(width=300, height=200)
    with pymupdf.open() as raster:
        original = raster.new_page(width=300, height=200)
        original.insert_text((10, 50), RECOGNIZED, fontsize=8)
        image = original.get_pixmap().tobytes("png")
    page.insert_image(pymupdf.Rect(0, 0, 300, 110) if figure else page.rect, stream=image)
    if notice:
        page.insert_text((10, 10), NOTICE, fontsize=6)
    if searchable:
        # Invisible recognized text over the whole scan, as searchable scans carry.
        page.insert_textbox(
            page.rect + (5, 5, -5, -5), (NATIVE + " ") * 12, fontsize=9, render_mode=3
        )
    if figure:
        page.insert_textbox(pymupdf.Rect(10, 115, 290, 195), (NATIVE + " ") * 8, fontsize=7)


def test_scan_under_native_notice_is_recognized_with_ocr(tmp_path, monkeypatch):
    path = tmp_path / "archive.pdf"
    with pymupdf.open() as document:
        scanned_page(document, notice=True)
        scanned_page(document, searchable=True)
        scanned_page(document, figure=True)
        document.save(path)
    calls = []

    def recognize(page, settings):
        calls.append(page.number)
        return RECOGNIZED

    monkeypatch.setattr(sources, "ocr_page", recognize)
    pages = sources.pdf(path, "PDF00001", {"enabled": True})
    # Only the overlaid scan needs OCR: the other pages carry their content as text.
    assert calls == [0]
    assert [p["extraction_status"] for p in pages] == ["ocr", "text", "text"]
    assert NOTICE in pages[0]["text"] and RECOGNIZED in pages[0]["text"]
    assert sources.extraction_complete(pages)
    # Without OCR, the notice alone does not count as having read the page.
    monkeypatch.setattr(sources, "ocr_page", lambda *a: pytest.fail("OCR is disabled"))
    pages = sources.pdf(path, "PDF00001")
    assert pages[0]["extraction_status"] == "text" and pages[0]["incomplete"]
    assert sources.SCAN_OVERLAY_REASON in pages[0]["reason"]
    assert "page 1" in sources.coverage_error(pages)
    assert not pages[1]["incomplete"] and not pages[2]["incomplete"]


def test_tesseract_adapter_streams_png_and_sets_timeout_without_shell(tmp_path, monkeypatch):
    path = make_pdf(tmp_path / "scan.pdf", ["scan"])
    monkeypatch.setattr(sources.shutil, "which", lambda name: "/synthetic path/tesseract")

    def run(args, **kwargs):
        assert args == [
            "/synthetic path/tesseract",
            "stdin",
            "stdout",
            "-l",
            "eng+ita",
            "--dpi",
            "150",
        ]
        assert kwargs["input"].startswith(b"\x89PNG")
        assert kwargs["timeout"] == 7
        assert not kwargs.get("shell")
        return subprocess.CompletedProcess(args, 0, RECOGNIZED.encode(), b"")

    monkeypatch.setattr(sources, "run_process", run)
    pages = sources.pdf(
        path, "PDF00001", {"enabled": True, "language": "eng+ita", "timeout_seconds": 7}
    )
    assert pages[0]["text"] == RECOGNIZED


def test_unavailable_tesseract_does_not_discard_native_pages(tmp_path, monkeypatch):
    path = make_pdf(tmp_path / "mixed.pdf", ["text", "scan"])
    monkeypatch.setattr(sources.shutil, "which", lambda name: None)
    monkeypatch.setattr(sources, "run_process", lambda *a, **k: pytest.fail("No engine"))
    pages = sources.pdf(path, "PDF00001", {"enabled": True})
    assert pages[0]["extraction_status"] == "text"
    assert "OCR unavailable" in pages[1]["reason"]


def test_tesseract_language_failure_records_stderr_for_diagnosis(tmp_path, monkeypatch):
    path = make_pdf(tmp_path / "scan.pdf", ["scan"])
    monkeypatch.setattr(sources.shutil, "which", lambda name: "tesseract")
    monkeypatch.setattr(
        sources,
        "run_process",
        lambda *a, **k: subprocess.CompletedProcess(a, 1, b"", b"Error opening language data eng"),
    )
    pages = sources.pdf(path, "PDF00001", {"enabled": True})
    assert pages[0]["extraction_status"] == "unprocessed"
    assert "Error opening language data eng" in pages[0]["reason"]


def test_interrupted_extraction_keeps_completed_page_cache(vault, monkeypatch):
    _, source, zotero, _, pipeline = vault
    enable_ocr(pipeline)
    path = make_pdf(source / "interrupted.pdf", ["scan", "scan"])
    zotero.paper("PAPER001", [("PDF00001", path, "main")])
    calls, interrupted = [], False

    def recognize(page, settings):
        nonlocal interrupted
        calls.append(page.number)
        if page.number == 1 and not interrupted:
            interrupted = True
            raise KeyboardInterrupt
        return RECOGNIZED

    monkeypatch.setattr(sources, "ocr_page", recognize)
    with pytest.raises(KeyboardInterrupt):
        pipeline.sync()
    assert pipeline.sync()["complete"]
    assert calls == [0, 1, 1]


def test_wsl_ocr_executable_uses_existing_local_path_translation(monkeypatch):
    raw = r"C:\Program Files\Tesseract-OCR\tesseract.exe"
    translated = PurePosixPath("/mnt/c/Program Files/Tesseract-OCR/tesseract.exe")
    seen = []

    def translate(value):
        seen.append(value)
        return translated

    monkeypatch.setattr(sources, "local_path", translate)
    monkeypatch.setattr(sources.shutil, "which", lambda name: name)
    result = sources.ocr_diagnostics({**sources.OCR_DEFAULTS, "enabled": True, "executable": raw})
    assert seen == [raw] and result["status"] == "available"
    assert result["resolved_executable"] == str(translated)


@pytest.mark.parametrize("enabled", [False, True])
def test_native_inspection_preserves_configured_ocr_setting_and_actual_read_coverage(
    tmp_path, monkeypatch, enabled
):
    path = make_pdf(tmp_path / "inspection.pdf", ["text", "scan"])
    settings = {**sources.OCR_DEFAULTS, "enabled": enabled}
    before = dict(settings)
    monkeypatch.setattr(
        sources, "ocr_page", lambda *a: pytest.fail("Inspection must not invoke OCR")
    )
    pages = sources.inspect_pdf(path, "PDF00001", settings)
    assert settings == before
    assert [p["extraction_status"] for p in pages] == ["text", "unprocessed"]
    assert all(
        p["ocr_configured_enabled"] is enabled and not p["ocr_attempted"]
        for p in sources.page_coverage(pages)
    )
    assert all(p["diagnostic_only"] for p in pages)
    assert ("OCR disabled" in pages[1]["reason"]) is (not enabled)
    assert not sources.extraction_complete(pages)


@pytest.mark.parametrize(
    "settings",
    [
        {"enabled": "yes"},
        {"dpi": True},
        {"dpi": 601},
        {"timeout_seconds": 0},
        {"min_text_chars": 0},
        {"language": "--help"},
        {"executable": ""},
    ],
)
def test_invalid_ocr_config_is_rejected(vault, settings):
    root, _, _, _, _ = vault
    config = yaml.safe_load((root / "config.yaml").read_text())
    config["ocr"] = settings
    (root / "config.yaml").write_text(yaml.safe_dump(config))
    with pytest.raises(VaultError, match="ocr\\."):
        Config.load(root)


def scans(vault, kinds):
    path = make_pdf(vault[1] / "scans.pdf", kinds)
    vault[2].paper("PAPER001", [("PDF00001", path, "main")], title="Scans")


def test_unread_pages_are_disclosed_and_never_sent_as_text(vault):
    root, _, _, agent, pipeline = vault
    scans(vault, ["text", "scan", "blank"])
    assert pipeline.sync()["complete"]
    payload = next(p for r, p in agent.calls if r == "literature")
    assert [p["locator"] for p in payload["pages"]] == ["page 1"]
    assert payload["coverage"] == "partial" and len(payload["page_processing"]) == 3
    approve(pipeline)
    note = (root / "Literature/Scans.md").read_text(encoding="utf-8")
    assert "> [!info] pages 2–3 could not be read completely." in note


def test_enabling_ocr_drafts_the_missing_pages_and_reuses_recognized_ones(vault, monkeypatch):
    root, _, _, agent, pipeline = vault
    scans(vault, ["text", "scan", "scan"])
    pipeline.sync()
    approve(pipeline)
    enable_ocr(pipeline)
    calls, recovered = [], False

    def recognize(page, settings):
        calls.append(page.number)
        if page.number == 2 and not recovered:
            raise RuntimeError("Temporary engine failure")
        return RECOGNIZED

    monkeypatch.setattr(sources, "ocr_page", recognize)
    pipeline.sync()
    assert calls == [1, 2]
    [draft] = pipeline.reviews()["reviews"]
    assert draft["replaces"] and draft["coverage"] == (
        "page 3 could not be read completely. "
        "page 2 read by OCR, which can contain recognition errors."
    )
    recovered = True
    pipeline.sync(reread=["zotero:PAPER001"])
    assert calls == [1, 2, 2]  # Page 2 is not recognized again.
    approve(pipeline)
    note = (root / "Literature/Scans.md").read_text(encoding="utf-8")
    assert "pages 2–3 read by OCR" in note and "could not be read" not in note


def test_a_scan_without_ocr_asks_no_agent_and_says_why(vault):
    _, _, _, agent, pipeline = vault
    scans(vault, ["scan", "blank"])
    [problem] = pipeline.sync()["problems"]
    assert "No readable text" in problem["error"] and not agent.calls


def test_doctor_and_dry_run_neither_recognize_nor_write(vault, monkeypatch):
    root, source, _, agent, pipeline = vault
    enable_ocr(pipeline)
    scans(vault, ["text", "scan"])
    work = {
        "id": "draft",
        "title": "Draft",
        "document_type": "report",
        "status": "draft",
        "source_type": "pdf",
        "source_path": str(make_pdf(source / "draft.pdf", ["text", "scan"])),
    }
    (root / "works.yaml").write_text(yaml.safe_dump({"works": [work]}))
    monkeypatch.setattr(sources, "ocr_page", lambda *a: pytest.fail("Diagnostics must not run OCR"))
    monkeypatch.setattr(sources.shutil, "which", lambda name: "/synthetic/tesseract")
    agent.authenticate = lambda: None
    before = {p: p.read_bytes() for p in root.rglob("*") if p.is_file()}
    assert len(pipeline.sync(dry_run=True)["to_read"]) == 2
    doctor = pipeline.doctor()
    assert not doctor["blocking_errors"] and doctor["ocr"]["status"] == "available"
    pages = doctor["pdf_pages"]["PDF00001"]
    assert [p["extraction_status"] for p in pages] == ["text", "unprocessed"]
    assert "OCR not run during native-text-only diagnostics" in pages[1]["reason"]
    assert any(w.startswith("Manuscript draft:") for w in doctor["warnings"])
    assert before == {p: p.read_bytes() for p in root.rglob("*") if p.is_file()}
    assert not agent.calls


def test_ocr_settings_do_not_change_the_reading_recipe_of_native_text(vault):
    pipeline = vault[-1]
    before = {s: stage_recipe(pipeline.config, s) for s in ("extraction", "literature")}
    enable_ocr(pipeline)
    assert stage_recipe(pipeline.config, "extraction") != before["extraction"]
    assert stage_recipe(pipeline.config, "literature") == before["literature"]
    # The threshold decides which pages lack text, so it affects every reading.
    pipeline.config.data["ocr"] = {"enabled": True, "min_text_chars": 500}
    assert stage_recipe(pipeline.config, "literature") != before["literature"]
