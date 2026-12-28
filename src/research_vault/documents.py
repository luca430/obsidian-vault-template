"""The documents one update considers: chosen Zotero items, registered works, own notes.

Each becomes a Document whose load() returns the text to read. Loading never contacts an
agent; extraction results are cached, so looking twice at an unchanged file is cheap.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from .agents import evidence_pages, fits, quote_in_pages, source_normalized
from .chunking import MAJOR_LATEX
from .entries import CONNECTIONS, heading, note_path, page_ranges, plain
from .macros import expand_reading
from .sources import inspect_pdf, manuscript, usable_pages
from .storage import VaultError, digest, file_hash
from .store import OWN_WORK, body

# A personal note shorter than this has no ideas to connect yet.
MIN_NOTE_CHARS = 200


@dataclass
class Document:
    identity: str
    kind: str  # literature, manuscript or personal
    role: str  # The agent that reads it.
    title: str
    label: str  # Short name shown on links, such as "Sekimoto 1998".
    work: str  # Documents of the same work never count twice.
    metadata: dict
    source: str | None  # Fingerprint of the content; None when nothing can be read.
    load: Callable[[], dict]
    error: str | None = None
    attachment_titles: dict | None = None


# --- Zotero items -------------------------------------------------------------------


def creators(data: dict) -> list[dict]:
    found = [c for c in data.get("creators", []) if isinstance(c, dict)]
    return [c for c in found if c.get("creatorType") in (None, "author")] or found


def bibliographic(key: str, item: dict, library: str) -> dict:
    data = item.get("data", {})
    people = creators(data)
    year = re.search(r"\b\d{4}\b", str(data.get("date", "")))
    scope = f"groups/{library.split('/')[1]}" if library.startswith("groups/") else "library"
    return {
        "title": str(data.get("title") or "").strip() or key,
        "authors": [
            " ".join(filter(None, [c.get("firstName"), c.get("lastName")])) or c.get("name", "")
            for c in people
        ],
        "surnames": [str(c.get("lastName") or c.get("name") or "").strip() for c in people],
        "year": int(year.group()) if year else None,
        "publication": str(
            data.get("publicationTitle") or data.get("bookTitle") or data.get("publisher") or ""
        ),
        "zotero": f"zotero://select/{scope}/items/{key}",
        "abstract": str(data.get("abstractNote") or ""),
        "tags": [t["tag"] for t in data.get("tags", []) if isinstance(t, dict) and t.get("tag")],
    }


def short_label(metadata: dict) -> str:
    names = [n for n in metadata["surnames"] if n]
    who = (
        ""
        if not names
        else names[0]
        if len(names) == 1
        else f"{names[0]} & {names[1]}"
        if len(names) == 2
        else f"{names[0]} et al."
    )
    return (
        plain(" ".join(filter(None, [who, str(metadata["year"] or "")])))
        if who
        else plain(metadata["title"])
    )


def annotations(item: dict) -> list[dict]:
    """The user's highlights and comments, without Zotero's bookkeeping fields."""
    kept = []
    for record in item.get("annotations", []):
        data = record.get("data", {})
        row = {
            name: data[field]
            for name, field in (
                ("text", "annotationText"),
                ("comment", "annotationComment"),
                ("page_label", "annotationPageLabel"),
                ("note", "note"),
            )
            if data.get(field)
        }
        if set(row) - {"page_label"}:
            kept.append(row)
    return kept


def coverage_text(read: list[tuple[str, list[dict]]], missing: int, opening=None) -> str:
    """One line for the note: what was not read, and what was read by OCR."""
    parts = []
    if opening:
        parts.append(f"Overview from the opening {opening}; later pages were not read.")
    for name, pages in read:
        prefix = f"{name}: " if name else ""
        gone = page_ranges([p["locator"] for p in pages if p.get("incomplete")])
        ocr = page_ranges([p["locator"] for p in pages if p.get("extraction_status") == "ocr"])
        if gone:
            parts.append(f"{prefix}{gone} could not be read completely.")
        if ocr:
            parts.append(f"{prefix}{ocr} read by OCR, which can contain recognition errors.")
    if missing:
        parts.append(f"{missing} attachment{'s' if missing > 1 else ''} could not be read.")
    return " ".join(parts)


def load_paper(config, item: dict, key: str, role: str, metadata: dict, processor) -> dict:
    chars = config.processing("overview_chars") if role == "overview" else None
    extracted, errors = [], []
    for attachment in item["attachments"]:
        if attachment["classification"] == "ignore":
            continue
        name = attachment["key"]
        if attachment.get("error"):
            errors.append(f"attachment {name}: {attachment['error']}")
            continue
        path = Path(attachment["path"])
        try:
            pages = processor.extract(path, name, attachment["sha256"], ocr_chars=chars)
            if file_hash(path) != attachment["sha256"]:
                raise VaultError("PDF changed while it was read; run Update again")
        except (VaultError, OSError) as exc:
            errors.append(f"attachment {name}: {exc}")
            continue
        extracted.append(
            (attachment, [{**p, "classification": attachment["classification"]} for p in pages])
        )
    if role == "overview":
        extracted = [e for e in extracted if e[0]["classification"] == "main"] or extracted
    pages = [p for _, found in extracted for p in found]
    header = {
        "document_kind": "paper",
        "metadata": {
            k: metadata[k] for k in ("title", "authors", "year", "publication", "abstract", "tags")
        },
        "annotations": annotations(item),
    }
    opening = None
    if role == "overview" and usable_pages(pages):
        readable = usable_pages(pages)
        window = next(processor.batches("overview", header, readable, chars))["pages"]
        header["processing_stage"] = "overview: only the opening pages are supplied"
        while len(window) > 1 and not fits(config, role, {**header, "pages": window}):
            window = window[:-1]
        supplied = {(p["source"], p["locator"]) for p in window}
        opening = f"{page_ranges([p['locator'] for p in window])} of {len(pages)}"
        extracted = [
            (a, [p for p in found if (p["source"], p["locator"]) in supplied])
            for a, found in extracted
        ]
        pages = window
    several = len(extracted) > 1
    return {
        "payload": {**header, "pages": pages},
        "pages": pages,
        "errors": errors,
        "missing_pages": sum(bool(p.get("incomplete")) for _, f in extracted for p in f),
        "ocr_pages": sum(p.get("extraction_status") == "ocr" for _, f in extracted for p in f),
        "coverage": coverage_text(
            [
                (
                    ("Supplement" if a["classification"] == "supplementary" else "Main text")
                    if several
                    else "",
                    found,
                )
                for a, found in extracted
            ],
            len(errors),
            opening,
        ),
    }


def papers(config, snapshot: dict, processor) -> list[Document]:
    library = config.zotero.get("library", "users/0")
    found = []
    for key, item in snapshot.items():
        role = config.reading_role(key, item["metadata"])
        if role is None:
            continue
        metadata = bibliographic(key, item["metadata"], library)
        files = [a for a in item["attachments"] if a["classification"] != "ignore"]
        readable = [a for a in files if not a.get("error")]
        found.append(
            Document(
                identity=f"zotero:{key}",
                kind="literature",
                role=role,
                title=metadata["title"],
                label=short_label(metadata),
                work=f"zotero:{key}",
                metadata=metadata,
                source=digest(
                    sorted([a["key"], a["sha256"], a["classification"]] for a in readable)
                )
                if readable
                else None,
                load=lambda i=item, k=key, r=role, m=metadata: load_paper(
                    config, i, k, r, m, processor
                ),
                error=None
                if readable
                else "; ".join(a["error"] for a in files)
                or "no PDF is attached to this item in Zotero",
                attachment_titles={
                    a["key"]: "suppl." for a in files if a["classification"] == "supplementary"
                },
            )
        )
    return found


# --- the user's own documents -------------------------------------------------------


def works(config, processor, inspect_only: bool) -> list[Document]:
    found = []
    for work in config.works():
        document, error = None, None
        try:
            document = manuscript(
                config,
                work,
                (lambda path, source, sha: inspect_pdf(path, source, config.ocr))
                if inspect_only
                else processor.extract,
            )
        except (VaultError, OSError) as exc:
            error = str(exc)

        def load(document=document):
            pages = document["pages"]
            return {
                "payload": {
                    "document_kind": "the user's own manuscript",
                    "metadata": {
                        k: document["metadata"][k] for k in ("title", "document_type", "status")
                    },
                    "pages": pages,
                },
                "pages": pages,
                "macros": document.get("latex_macros"),
                "errors": [],
                "missing_pages": sum(bool(p.get("incomplete")) for p in pages),
                "ocr_pages": sum(p.get("extraction_status") == "ocr" for p in pages),
                "coverage": coverage_text([("", pages)], 0),
            }

        found.append(
            Document(
                identity=f"work:{work['id']}",
                kind="manuscript",
                role="manuscript",
                title=work["title"],
                label=plain(work["title"]),
                work=OWN_WORK,
                metadata={k: work[k] for k in ("title", "document_type", "status")},
                source=digest(sorted(document["files"].values())) if document else None,
                load=load,
                error=error,
            )
        )
    return found


def own_text(text: str) -> str:
    """A personal note without its properties and without the links added on approval."""
    return re.sub(
        rf"^{re.escape(CONNECTIONS)}[ \t]*$.*?(?=^#{{1,2}} |\Z)", "", body(text), flags=re.M | re.S
    ).strip()


def personal_notes(notes: dict[str, str]) -> list[Document]:
    found = []
    for name, text in notes.items():
        if not name.startswith("My Notes/"):
            continue
        content = own_text(text)
        if len(content) < MIN_NOTE_CHARS:
            continue
        title = heading(name, text)
        pages = [{"source": name, "locator": "note", "text": content}]
        found.append(
            Document(
                identity=f"note:{name}",
                kind="personal",
                role="manuscript",
                title=title,
                label=plain(title),
                work=OWN_WORK,
                metadata={"title": title},
                source=digest(content),
                load=lambda t=title, p=pages: {
                    "payload": {
                        "document_kind": "personal note",
                        "metadata": {"title": t},
                        "pages": p,
                    },
                    "pages": p,
                    "errors": [],
                    "missing_pages": 0,
                    "ocr_pages": 0,
                    "coverage": "",
                },
            )
        )
    return found


# --- from the agent's answer to a stored reading ------------------------------------


def latex_sections(pages: list[dict]) -> list[tuple[str, str, str]]:
    """(source, section title, normalized text) in reading order, across included files."""
    found, title = [], ""
    for page in pages:
        cursor = 0
        for match in MAJOR_LATEX.finditer(page["text"]):
            found.append((page["source"], title, page["text"][cursor : match.start()]))
            cursor, title = match.end(), match[2]
        found.append((page["source"], title, page["text"][cursor:]))
    return [(source, title, source_normalized(text)) for source, title, text in found]


def stored_reading(result: dict, loaded: dict, old: dict | None, first: int) -> tuple[dict, int]:
    """Give every idea a stable id and check its quotes against the pages.

    An idea resting on the same quote as before keeps its id, so links to it survive a new
    reading; other ideas get ids never used before in this note.
    """
    pages = usable_pages(loaded["pages"])
    result = expand_reading(result, loaded.get("macros") or {})
    sections = latex_sections(pages) if any(p["locator"] == "LaTeX source" for p in pages) else []
    known = {}
    for idea in (old or {}).get("ideas", []):
        for evidence in idea["evidence"]:
            known.setdefault((evidence["source"], source_normalized(evidence["quote"])), idea["id"])
    ideas, used = [], set()
    for idea in result["ideas"]:
        evidence = [dict(e) for e in idea["evidence"]]
        for e in evidence:
            quote = source_normalized(e["quote"])
            section = next((t for s, t, x in sections if s == e["source"] and quote in x), "")
            if section:
                e["section"] = section
        same = (known.get((e["source"], source_normalized(e["quote"]))) for e in evidence)
        block = next((b for b in same if b and b not in used), None)
        if block is None:
            block, first = f"i{first}", first + 1
        used.add(block)
        ideas.append(
            {
                "id": block,
                "text": idea["text"],
                "core": idea["core"],
                "concepts": list(dict.fromkeys(" ".join(c.split()) for c in idea["concepts"])),
                "evidence": evidence,
                "unverified": any(
                    not quote_in_pages(e["quote"], evidence_pages(e, pages)) for e in evidence
                ),
            }
        )
    if not any(i["core"] for i in ideas):
        for idea in ideas[:5]:
            idea["core"] = True
    return {"gist": result["gist"], "ideas": ideas, "questions": result["questions"]}, first


def new_note_path(store, document: Document) -> str:
    """A free file name; two works with one title are told apart by their identity."""
    folder = "Literature" if document.kind == "literature" else "My Work"
    taken = {n.casefold() for n in store.notes} | {
        str(r["note"]).casefold() for k, r in store.documents.items() if k != document.identity
    }
    name = note_path(folder, document.title, store.root)
    if name.casefold() in taken:
        suffix = f" ({document.identity.partition(':')[2]})"
        name = note_path(folder, document.title, store.root, suffix)
    return name
