"""Read-only PDF and constrained LaTeX extraction with explicit provenance."""

from __future__ import annotations

import re
import shutil
from pathlib import Path

from .cancellation import run_process
from .config import OCR_DEFAULTS, Config
from .macros import definitions
from .paths import local_path
from .storage import VaultError, digest, file_hash


def ocr_diagnostics(settings: dict) -> dict:
    """Check local availability without running OCR or sending any source material."""
    result = {**settings, "status": "disabled", "resolved_executable": None}
    if settings["enabled"]:
        try:
            executable = shutil.which(str(local_path(settings["executable"])))
            result.update(
                status="available" if executable else "unavailable",
                resolved_executable=executable,
            )
        except (OSError, VaultError) as exc:
            result.update(status="unavailable", reason=str(exc))
    return result


def ocr_languages(settings: dict) -> list[str]:
    """Recognition languages the configured Tesseract reports; reads no source material."""
    executable = ocr_diagnostics({**settings, "enabled": True})["resolved_executable"]
    if not executable:
        raise VaultError(f"Tesseract was not found: {settings['executable']}")
    result = run_process([executable, "--list-langs"], capture_output=True, timeout=30)
    output = (result.stdout + result.stderr).decode("utf-8", errors="replace")
    if result.returncode:
        raise VaultError(f"Tesseract exited {result.returncode}: {output.strip()[:500]}")
    # The first line names the data folder; "osd" detects orientation, not text.
    return sorted(
        {
            line.strip()
            for line in output.splitlines()[1:]
            if re.fullmatch(r"[A-Za-z0-9_]+", line.strip()) and line.strip() != "osd"
        }
    )


def ocr_page(page, settings: dict) -> str:
    """Render only a deficient page; stream PNG bytes to local Tesseract, without a shell."""
    import pymupdf

    executable = ocr_diagnostics(settings)["resolved_executable"]
    if not executable:
        raise VaultError("OCR unavailable: configured Tesseract executable was not found")
    image = page.get_pixmap(dpi=settings["dpi"], colorspace=pymupdf.csRGB, alpha=False)
    result = run_process(
        [executable, "stdin", "stdout", "-l", settings["language"], "--dpi", str(settings["dpi"])],
        input=image.tobytes("png"),
        capture_output=True,
        timeout=settings["timeout_seconds"],
    )
    if result.returncode:
        detail = result.stderr.decode("utf-8", errors="replace").strip()[:1000]
        raise VaultError(f"Tesseract exited {result.returncode}: {detail}")
    return result.stdout.decode("utf-8")


def usable_pages(pages: list[dict]) -> list[dict]:
    return [p for p in pages if p.get("extraction_status") != "unprocessed" and p["text"].strip()]


def extraction_complete(pages: list[dict]) -> bool:
    return bool(pages) and all(
        p.get("extraction_status") != "unprocessed" and not p.get("incomplete") for p in pages
    )


def page_coverage(pages: list[dict]) -> list[dict]:
    """Coverage metadata is never source text or evidence of reading a missing page."""
    return [
        {
            k: p[k]
            for k in (
                "source",
                "locator",
                "extraction_status",
                "incomplete",
                "reason",
                "diagnostic_only",
                "ocr_configured_enabled",
                "ocr_attempted",
            )
            if k in p
        }
        for p in pages
        if "extraction_status" in p
    ]


def coverage_error(pages: list[dict]) -> str | None:
    missing = [
        f"{p['locator']}: {p.get('reason', 'insufficient extractable text')}"
        for p in pages
        if p.get("extraction_status") == "unprocessed" or p.get("incomplete")
    ]
    return "Incomplete PDF coverage; " + "; ".join(missing) if missing else None


# A page counts as a scan when a raster image covers most of it while its native text
# covers little: the text is then an overlay, such as a digitization notice or a
# download stamp, and the content is in the image. A searchable scan's invisible text
# layer covers the page, and a digital page with a figure keeps its body text.
SCAN_IMAGE_SHARE = 0.75
SCAN_TEXT_SHARE = 0.15
SCAN_OVERLAY_REASON = (
    "Native text covers little of a page that is mostly an image (possibly a scan under "
    "an overlaid notice); the image content is unverified"
)


def scanned_under_overlay(page) -> bool:
    """Whether a page with native text is mostly an image that this text does not cover."""
    try:
        area = page.rect.get_area()
        images = sum((page.rect & info["bbox"]).get_area() for info in page.get_image_info())
        text = sum(
            (page.rect & block[:4]).get_area() for block in page.get_text("blocks") if block[6] == 0
        )
    except Exception:
        return False
    return area > 0 and images >= SCAN_IMAGE_SHARE * area and text <= SCAN_TEXT_SHARE * area


def extract_pdf_page(document, index: int, source: str, settings: dict) -> dict:
    record = {
        "source": source,
        "locator": f"page {index + 1}",
        "text": "",
        "extraction_status": "unprocessed",
        "incomplete": True,
        "extraction_warnings": [
            "PDF text order, equations and table structure are unverified. Figure/image understanding was not performed."
        ],
    }
    reasons = []
    try:
        page = document[index]
    except Exception as exc:
        record["reason"] = f"Page could not be loaded: {exc}"
        return record
    try:
        record["text"] = page.get_text()
        if record["text"].strip():
            record["extraction_status"] = "text"
    except Exception as exc:
        reasons.append(f"Native text extraction failed: {exc}")
    if len("".join(record["text"].split())) < settings["min_text_chars"]:
        reasons.append(
            "Insufficient extractable text (possibly blank or image-only; content unverified)"
        )
    elif scanned_under_overlay(page):
        reasons.append(SCAN_OVERLAY_REASON)
    else:
        record["incomplete"] = False
        return record
    if settings["enabled"]:
        try:
            recognized = ocr_page(page, settings)
            if recognized.strip():
                native = record["text"]
                # Preserve sparse native content as well as the recognized text.
                record.update(text=recognized, extraction_status="ocr")
                if native.strip() and native.strip() not in recognized:
                    record["text"] = native + "\n" + recognized
                record["extraction_warnings"].append(
                    "OCR text is unverified and may contain recognition errors, especially in mathematics and tables; consult the original page."
                )
                if len("".join(recognized.split())) >= settings["min_text_chars"]:
                    record["incomplete"] = False
                    return record
            reasons.append("OCR returned insufficient text")
        except Exception as exc:
            reasons.append(f"OCR failed: {exc}")
    else:
        reasons.append("OCR disabled; no OCR was performed")
    record["reason"] = "; ".join(reasons)
    record["extraction_warnings"].append(record["reason"])
    return record


# Reason recorded for scanned pages beyond a summary-only item's opening pages.
OCR_BEYOND_OPENING = "OCR not run: summary-only items are read only from their opening pages"


def pdf(
    path: Path, source: str, ocr: dict | None = None, page_cache=None, ocr_chars=None
) -> list[dict]:
    """Every page's native text; OCR for deficient pages.

    With ocr_chars, OCR stops once the pages so far supply that much usable text: later
    pages keep their native text only, and pages without it are recorded as not read.
    """
    settings = {**OCR_DEFAULTS, **(ocr or {})}
    try:
        import pymupdf

        with pymupdf.open(path) as document:
            if document.needs_pass:
                raise VaultError(f"Encrypted PDF: {path.name}")
            pages, supplied = [], 0
            for i in range(len(document)):
                opening = ocr_chars is None or supplied < ocr_chars

                def extract(opening=opening):
                    page = extract_pdf_page(
                        document, i, source, settings if opening else {**settings, "enabled": False}
                    )
                    if not opening and settings["enabled"] and "reason" in page:
                        old = "OCR disabled; no OCR was performed"
                        page["reason"] = page["reason"].replace(old, OCR_BEYOND_OPENING)
                        page["extraction_warnings"] = [
                            w.replace(old, OCR_BEYOND_OPENING) for w in page["extraction_warnings"]
                        ]
                    return page

                # Native-only pages beyond the opening are never cached as OCR results.
                page = page_cache(i, extract) if page_cache and opening else extract()
                if page.get("extraction_status") != "unprocessed":
                    supplied += len(page["text"].strip())
                pages.append(page)
            if not pages:
                raise VaultError("PDF has no pages")
    except Exception as exc:
        raise VaultError(f"Unreadable PDF {path.name}: {exc}") from exc
    return pages


def inspect_pdf(path: Path, source: str, settings: dict) -> list[dict]:
    """Inspect native text without confusing skipped diagnostic work with configuration."""
    pages = pdf(path, source, {**settings, "enabled": False})
    for page in pages:
        page.update(
            diagnostic_only=True, ocr_configured_enabled=settings["enabled"], ocr_attempted=False
        )
        if settings["enabled"]:
            old = "OCR disabled; no OCR was performed"
            replacement = "OCR not run during native-text-only diagnostics; OCR is enabled for synchronization"
            if "reason" in page:
                page["reason"] = page["reason"].replace(old, replacement)
            page["extraction_warnings"] = [
                warning.replace(old, replacement) for warning in page.get("extraction_warnings", [])
            ]
    return pages


def latex(config: Config, path: Path) -> tuple[list[dict], dict[str, str]]:
    """Read a LaTeX project once, in reading order, attributing text to its file.

    Each \\input/\\include is replaced by the included file's text, and the
    result is split into consecutive segments, one per stretch of a single file.
    Every character is sent to the model exactly once, evidence can still cite the
    file it came from, and section order follows the compiled document.
    """
    hashes: dict[str, str] = {}
    pages = []
    active: set[Path] = set()
    directive = re.compile(r"\\(?:input|include)\s*\{([^{}]+)\}")

    def emit(current: Path, text: str) -> None:
        if text.strip():
            pages.append({"source": str(current), "locator": "LaTeX source", "text": text})

    def visit(current: Path) -> None:
        current = config.authorized(str(current))
        if current in active:
            raise VaultError(f"Cyclic LaTeX include: {current.name}")
        if len(active) >= 100:
            raise VaultError("LaTeX include depth exceeds 100")
        active.add(current)
        text = current.read_text(encoding="utf-8")
        hashes[str(current)] = file_hash(current)
        # Keep mathematics; remove only unescaped comment tails for include parsing.
        text = re.sub(r"(?<!\\)%[^\n]*", "", text)
        # Match complete control words so commands like \\includegraphics are ignored here.
        if re.search(r"\\(?:input|include)(?![A-Za-z])\s*(?!\s*\{)[^\s{]", text):
            raise VaultError("Only literal braced LaTeX input/include directives are supported")
        cursor = 0
        for match in directive.finditer(text):
            name = match.group(1)
            if any(c in name for c in "\\#$~") or Path(name).is_absolute():
                raise VaultError("Dynamic or absolute LaTeX includes are unsupported")
            emit(current, text[cursor : match.start()])
            child = current.parent / name
            visit(child if child.suffix else child.with_suffix(".tex"))
            cursor = match.end()
        emit(current, text[cursor:])
        active.remove(current)

    visit(path)
    return pages, hashes


def manuscript(config: Config, work: dict, pdf_reader=None) -> dict:
    path = config.authorized(work["source_path"])
    macros: dict[str, dict] = {}
    if work["source_type"] == "latex":
        pages, hashes = latex(config, path)
        # A chapter registered on its own needs the preamble that defines its commands.
        if work.get("macros_path"):
            preamble = config.authorized(work["macros_path"])
            hashes[str(preamble)] = file_hash(preamble)
            macros = definitions(preamble.read_text(encoding="utf-8"))
        macros = definitions("\n".join(p["text"] for p in pages), macros)
    else:
        hashes = {str(path): file_hash(path)}
        pages = (
            pdf_reader(path, str(path), hashes[str(path)])
            if pdf_reader
            else pdf(path, str(path), config.ocr)
        )
    if work.get("bibliography_path"):
        bibliography = config.authorized(work["bibliography_path"])
        hashes[str(bibliography)] = file_hash(bibliography)
        pages.append(
            {
                "source": str(bibliography),
                "locator": "bibliography (attribution only)",
                "text": bibliography.read_text(encoding="utf-8"),
            }
        )
    document = {
        "metadata": work,
        "pages": pages,
        "files": hashes,
        "fingerprint": digest([work, hashes]),
    }
    if macros:
        document["latex_macros"] = macros
    return document
