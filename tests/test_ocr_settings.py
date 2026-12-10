"""OCR settings: chosen in project setup, and re-processing only documents that need OCR."""

from __future__ import annotations

import os

import pymupdf
import pytest
import yaml
from conftest import write_pdf

from research_vault.config import Config
from research_vault.pipeline import Pipeline
from research_vault.project_settings import inspect_project, save_project
from research_vault.storage import VaultError


def write_scanned(path):
    """One page of text, then a page without any extractable text."""
    document = pymupdf.open()
    document.new_page().insert_text((72, 72), "Synthetic opening page with native text.")
    document.new_page()
    document.save(path)
    document.close()
    return path


def fake_tesseract(folder):
    script = folder / "fake-tesseract"
    script.write_text(
        "#!/bin/sh\n"
        "echo 'List of available languages in \"/synthetic/\" (3):'\n"
        "echo eng\necho ita\necho osd\n"
    )
    script.chmod(0o755)
    return script


def set_ocr(root, **ocr):
    data = yaml.safe_load((root / "config.yaml").read_text())
    data["ocr"] = {**data.get("ocr", {}), **ocr}
    (root / "config.yaml").write_text(yaml.safe_dump(data))
    return Config.load(root)


@pytest.fixture
def ocr_vault(vault):
    root, sources, z, agent, pipeline = vault
    z.paper("PAPER001", [("PDF00001", write_pdf(sources / "native.pdf"), "main")])
    z.paper("SCAN0001", [("PDF00002", write_scanned(sources / "scan.pdf"), "main")])
    pipeline.sync()
    return root, sources, z, agent, pipeline


def called(agent):
    return sorted({payload.get("item_key") for _, payload in agent.calls} - {None})


def test_changing_ocr_reprocesses_only_documents_with_pages_lacking_text(ocr_vault):
    root, _, z, agent, pipeline = ocr_vault
    before = pipeline.state()["papers"]
    agent.calls.clear()
    pipeline = Pipeline(set_ocr(root, enabled=True, executable="missing-tesseract"), z, agent)
    pipeline.sync()
    after = pipeline.state()["papers"]
    assert "PAPER001" not in called(agent)
    assert after["PAPER001"]["summary_recipe"] == before["PAPER001"]["summary_recipe"]
    assert after["SCAN0001"]["summary_recipe"] != before["SCAN0001"]["summary_recipe"]
    pages = after["SCAN0001"]["attachment_processing"]["PDF00002"]["page_processing"]
    assert "OCR" in pages[1]["reason"] and "OCR disabled" not in pages[1]["reason"]

    # Recorded coverage keeps the recipe stable: an unchanged sync selects nothing.
    agent.calls.clear()
    pipeline.sync()
    assert agent.calls == []
    assert pipeline.state()["papers"]["SCAN0001"]["fingerprint"] == after["SCAN0001"]["fingerprint"]


@pytest.mark.skipif(os.name == "nt", reason="the synthetic executable is a POSIX shell script")
def test_project_setup_reports_and_saves_ocr_settings(ocr_vault, tmp_path):
    root, *_ = ocr_vault
    tesseract = fake_tesseract(tmp_path)
    path = root / "config.yaml"
    path.write_text(path.read_text() + "# Local comment\n")
    report = inspect_project(Config.load(root), list_collections=False)
    assert report["ocr"]["enabled"] is False
    assert report["ocr_documents"] == [
        {"key": "SCAN0001", "title": "Synthetic item", "missing_pages": 1, "ocr_pages": 0}
    ]
    request = {k: report[k] for k in ("plan_token", "source_roots", "works", "ocr")}

    before = path.read_bytes()
    save_project(Config.load(root), request)
    assert path.read_bytes() == before

    request["ocr"] = {**report["ocr"], "enabled": True, "executable": str(tesseract)}
    request["ocr"]["language"] = "eng+deu"
    with pytest.raises(VaultError, match="language not installed: deu. Installed: eng, ita"):
        save_project(Config.load(root), request)
    assert path.read_bytes() == before

    request["ocr"]["language"] = "eng+ita"
    report = save_project(Config.load(root), request)
    assert Config.load(root).ocr["enabled"] and Config.load(root).ocr["language"] == "eng+ita"
    assert report["ocr_check"] == {
        "executable": str(tesseract),
        "languages": ["eng", "ita"],
        "error": None,
    }
    assert "# Local comment" in path.read_text()

    request = {**request, "plan_token": report["plan_token"], "ocr": {"dpi": 900}}
    with pytest.raises(VaultError, match="at most 600"):
        save_project(Config.load(root), request)


def test_unavailable_tesseract_is_reported_without_failing_setup(ocr_vault):
    root, *_ = ocr_vault
    set_ocr(root, executable="missing-tesseract")
    report = inspect_project(Config.load(root), list_collections=False)
    assert report["ocr_check"]["languages"] == []
    assert "not found" in report["ocr_check"]["error"]
