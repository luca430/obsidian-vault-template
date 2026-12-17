"""Validated Zotero and personal-work setup without running synchronization."""

import re
import subprocess
from copy import deepcopy

import yaml

from .config import KEY, SUMMARY_ONLY_TAG, Config, load_yaml, tagged_summary_only
from .notes import impact, read_notes, references
from .paths import accessible, local_path
from .pipeline import STATE, Pipeline, initial_state
from .recipes import OCR_RUN_SETTINGS
from .settings_yaml import replace_yaml_field
from .sources import ocr_diagnostics, ocr_languages
from .storage import VaultError, commit, digest, frontmatter, inside, read_json
from .zotero import Zotero


def _text(root, filename):
    path = inside(root, filename)
    return path.read_text(encoding="utf-8") if path.exists() else None


def _token(root):
    return digest([_text(root, "config.yaml"), _text(root, "works.yaml")])


def _state(root):
    state = read_json(inside(root, STATE), initial_state())
    if not isinstance(state, dict) or state.get("schema") not in (1, 2):
        raise VaultError(
            "Unsupported vault state. Restore matching code or recover the state first."
        )
    return state


def _saved_identity(root):
    return _state(root).get("identity")


def _byline(data):
    creators = [c for c in data.get("creators", []) if isinstance(c, dict)]
    first = (
        str(creators[0].get("lastName") or creators[0].get("name") or "").strip()
        if creators
        else ""
    )
    if first and len(creators) > 1:
        first += " et al."
    year = re.search(r"\b\d{4}\b", str(data.get("date", "")))
    return ", ".join(part for part in (first, year and year.group()) if part)


def _processed_as(record):
    if not isinstance(record, dict) or not record.get("processed"):
        return None
    return "summary_only" if record.get("processing_role") == "overview" else "full"


def _literature(config, live):
    """Parent items to choose summary-only literature from, with how each was last processed.

    Live: the configured Zotero collection as it is now. Otherwise, or when Zotero cannot be
    reached, the literature of the last sync. Titles and creators are shown as plain text only.
    """
    papers = _state(config.root).get("papers", {})
    members, error = None, None
    if live and KEY.fullmatch(str(config.zotero.get("collection_key", ""))):
        try:
            members, _ = Zotero(config).members()
        except (VaultError, OSError, ValueError) as exc:
            error = str(exc)
    if members is None:
        members = {
            key: record.get("metadata")
            for key, record in papers.items()
            if isinstance(record, dict) and record.get("disposition") != "absent"
        }
        source = "sync"
    else:
        source = "zotero"
    rows = []
    for key, metadata in members.items():
        data = metadata.get("data") if isinstance(metadata, dict) else None
        data = data if isinstance(data, dict) else {}
        rows.append(
            {
                "key": key,
                "title": str(data.get("title") or "").strip() or key,
                "byline": _byline(data),
                "tagged": tagged_summary_only(metadata),
                "processed_as": _processed_as(papers.get(key)),
            }
        )
    rows.sort(key=lambda row: (row["title"].casefold(), row["key"]))
    return rows, source, error


def _ocr_check(settings):
    """Whether the configured Tesseract runs, and its languages; never reads a source."""
    check = {"executable": None, "languages": [], "error": None}
    try:
        check["executable"] = ocr_diagnostics({**settings, "enabled": True})["resolved_executable"]
        check["languages"] = ocr_languages(settings)
    except (VaultError, OSError, subprocess.SubprocessError) as exc:
        check["error"] = str(exc)
    return check


def _ocr_documents(state):
    """Documents whose last extraction had pages without native text, or OCR'd pages."""
    rows = []
    records = [
        (
            key,
            record,
            [
                p
                for e in record.get("attachment_processing", {}).values()
                if isinstance(e, dict)
                for p in e.get("page_processing") or []
            ],
        )
        for key, record in state.get("papers", {}).items()
        if isinstance(record, dict) and record.get("disposition") != "absent"
    ] + [
        (f"work:{key}", record, record.get("page_processing") or [])
        for key, record in state.get("works", {}).items()
        if isinstance(record, dict)
    ]
    for key, record, pages in records:
        pages = [p for p in pages if isinstance(p, dict)]
        missing = sum(bool(p.get("incomplete")) for p in pages)
        recognized = sum(p.get("extraction_status") == "ocr" for p in pages)
        if not missing and not recognized:
            continue
        data = (record.get("metadata") or {}).get("data") or record.get("metadata") or {}
        rows.append(
            {
                "key": key,
                "title": str(data.get("title") or "").strip() or key,
                "missing_pages": missing,
                "ocr_pages": recognized,
            }
        )
    return sorted(rows, key=lambda row: (row["title"].casefold(), row["key"]))


def _undecided_links(root, state, note):
    """Link and consolidation reviews involving note that still await a decision."""
    count = 0
    for record in state.get("proposals", {}).values():
        if record.get("applied") or record.get("superseded_by") or record.get("resolution"):
            continue
        payload = record.get("payload") or {}
        links = [payload] if record.get("kind") == "link" else payload.get("links") or []
        if not any(note in (link.get("source"), link.get("target")) for link in links):
            continue
        try:
            status = frontmatter(inside(root, record["path"]).read_text(encoding="utf-8"))[0]
        except (VaultError, OSError, KeyError):
            status = {}
        count += status.get("status", "pending") == "pending"
    return count


def summary_only_impact(config, state, keys):
    """What switching analyzed papers to summary-only changes; links themselves are kept."""
    notes = read_notes(config.root)
    concepts = (state.get("concept_registry") or {}).get("concepts", {})
    rows = []
    for key in keys:
        record = state["papers"][key]
        note = record.get("note")
        text = notes.get(note, "")
        start, end = text.find("<!-- links:start -->"), text.find("<!-- links:end -->")
        section = text[start:end] if 0 <= start < end else ""
        data = (record.get("metadata") or {}).get("data") or {}
        rows.append(
            {
                "key": key,
                "title": str(data.get("title") or "").strip() or key,
                "note": note,
                "incoming": [
                    name
                    for name in (impact(note, notes)["incoming"] if note in notes else [])
                    if name != note
                ],
                "approved_links": sum(
                    ref.target is not None for ref in references(section, note, notes)
                ),
                "pending_links": _undecided_links(config.root, state, note),
                "concepts": sorted(
                    str(concept.get("title", ""))
                    for concept in concepts.values()
                    if isinstance(concept, dict) and set(concept.get("sources", {})) == {note}
                ),
            }
        )
    return rows


def _collections(config):
    collections = Zotero(config).listing("collections")
    by_key = {item["key"]: item["data"] for item in collections}

    def label(key):
        names, seen = [], set()
        while key in by_key:
            if key in seen:
                raise VaultError("Zotero returned a cyclic collection hierarchy")
            seen.add(key)
            collection = by_key[key]
            name = collection.get("name")
            if not isinstance(name, str) or not name.strip():
                raise VaultError("Zotero returned a collection without a name")
            names.append(name)
            parent = collection.get("parentCollection")
            key = parent if isinstance(parent, str) else ""
        return " / ".join(reversed(names))

    return sorted(
        [{"key": key, "name": label(key)} for key in by_key],
        key=lambda row: (row["name"].casefold(), row["key"]),
    )


def _registered_works(root):
    path = inside(root, "works.yaml")
    works = load_yaml(path).get("works", []) if path.exists() else []
    if not isinstance(works, list) or any(not isinstance(work, dict) for work in works):
        raise VaultError("The personal works registry must contain a list of work mappings")
    return works


def inspect_project(config, library=None, *, list_collections=True, list_literature=False):
    token = _token(config.root)
    config = Config.load(config.root, allow_unconfigured=True)
    identity = _saved_identity(config.root)
    locked = identity is not None and identity == config.identity
    z = config.zotero
    library = library if library is not None else z.get("library", "users/0")
    probe = Config.load(
        config.root,
        data_override={**config.data, "zotero": {**z, "library": library}},
        allow_unconfigured=True,
    )
    collections, error = [], None
    if list_collections:
        try:
            if locked and library != z.get("library", "users/0"):
                raise VaultError("This vault is already tied to its Zotero library")
            collections = _collections(probe)
        except (VaultError, OSError, ValueError) as exc:
            error = str(exc)
    # Existing paths can be repaired together with their source roots in the editor.
    works = _registered_works(config.root)
    literature, literature_source, literature_error = _literature(config, list_literature)
    if token != _token(config.root):
        raise VaultError("Configuration changed while loading project settings. Try again.")
    return {
        "plan_token": token,
        "zotero": {
            "library": z.get("library", "users/0"),
            "collection_key": z.get("collection_key") or "",
            "include_subcollections": z.get("include_subcollections", False),
        },
        "collection_library": library,
        "collection_locked": locked,
        "collection_needs_repair": identity is not None and not locked,
        "collections": collections,
        "collection_error": error,
        "source_roots": config.data.get("source_roots", []),
        "works": works,
        "summary_only": config.data.get("literature", {}).get("summary_only", []),
        "summary_only_tag": SUMMARY_ONLY_TAG,
        "skip": config.data.get("literature", {}).get("skip", []),
        "review_summaries": config.review_summaries,
        "literature": literature,
        "literature_source": literature_source,
        "literature_error": literature_error,
        "ocr": {k: config.ocr[k] for k in OCR_RUN_SETTINGS},
        "ocr_check": _ocr_check(config.ocr),
        "ocr_documents": _ocr_documents(_state(config.root)),
    }


def save_project(config, request):
    required = {"plan_token", "source_roots", "works"}
    if (
        not isinstance(request, dict)
        or set(request)
        - {"zotero", "summary_only", "confirm_summary_only", "skip", "ocr", "review_summaries"}
        != required
    ):
        raise VaultError("Invalid project settings request")
    if request["plan_token"] != _token(config.root):
        raise VaultError("Configuration changed. Reload project settings before saving.")
    config = Config.load(config.root, allow_unconfigured=True)
    data = deepcopy(config.data)
    update_collection = "zotero" in request
    if update_collection:
        z = request["zotero"]
        if not isinstance(z, dict) or set(z) != {
            "library",
            "collection_key",
            "include_subcollections",
        }:
            raise VaultError("Choose a Zotero library and collection")
        if not isinstance(z["collection_key"], str):
            raise VaultError("Choose a Zotero collection")
        data["zotero"] = {**config.zotero, **z}
    data["source_roots"] = request["source_roots"]
    fields = ["source_roots"]
    for field in ("summary_only", "skip"):
        if field not in request:
            continue
        keys = request[field]
        if not isinstance(keys, list) or any(not isinstance(key, str) for key in keys):
            raise VaultError(f"literature.{field} must be a list of Zotero parent item keys")
        keys = list(dict.fromkeys(keys))
        if keys or field in data.get("literature", {}):
            data["literature"] = {**data.get("literature", {}), field: keys}
            if "literature" not in fields:
                fields.append("literature")
    if "review_summaries" in request:
        if not isinstance(request["review_summaries"], bool):
            raise VaultError("review_summaries must be true or false")
        if request["review_summaries"] != config.review_summaries:
            data["review_summaries"] = request["review_summaries"]
            fields.append("review_summaries")
    ocr_changed = False
    if "ocr" in request:
        ocr = request["ocr"]
        if not isinstance(ocr, dict) or set(ocr) - set(OCR_RUN_SETTINGS):
            raise VaultError("Invalid OCR settings")
        ocr_changed = {**config.ocr, **ocr} != config.ocr
        if ocr_changed:
            data["ocr"] = {**data.get("ocr", {}), **ocr}
            fields.append("ocr")
    proposed = Config.load(
        config.root, data_override=data, allow_unconfigured=not update_collection
    )
    if ocr_changed and proposed.ocr["enabled"]:
        # A sync with unusable OCR would only record failed pages; check before saving.
        try:
            installed = ocr_languages(proposed.ocr)
        except (OSError, subprocess.SubprocessError) as exc:
            raise VaultError(f"Tesseract could not be run: {exc}") from exc
        missing = [name for name in proposed.ocr["language"].split("+") if name not in installed]
        if missing:
            raise VaultError(
                f"Tesseract language not installed: {', '.join(missing)}. Installed: {', '.join(installed) or 'none'}"
            )
    identity = _saved_identity(config.root)
    if identity not in (None, proposed.identity):
        raise VaultError(
            "This initialized vault is tied to its Zotero collection. Use a separate vault for another collection."
        )
    state = Pipeline(proposed).state()
    if update_collection and (identity is None or proposed.identity != config.identity):
        if proposed.zotero["collection_key"] not in {row["key"] for row in _collections(proposed)}:
            raise VaultError("The selected collection was not found in the selected Zotero library")
    works = proposed.validate_works(request["works"])
    previous_works = _registered_works(config.root)
    old_works = {work.get("id"): work for work in previous_works if isinstance(work.get("id"), str)}
    for root in proposed.data["source_roots"]:
        if root not in config.data.get("source_roots", []) and (
            not root.strip() or not (proposed.root / local_path(root)).is_dir()
        ):
            raise VaultError(f"Choose an existing source folder: {root}")
    for work in works:
        previous = old_works.get(work["id"], {})
        if any(previous.get(key) != work.get(key) for key in ("source_path", "source_type")):
            path = proposed.authorized(work["source_path"])
            suffix = ".tex" if work["source_type"] == "latex" else ".pdf"
            if path.suffix.lower() != suffix:
                raise VaultError(f"{work['id']}: choose a readable {suffix} file")
            accessible(path, work["source_path"])
        else:
            for name in state["works"].get(work["id"], {}).get("files", {}):
                proposed.authorized(name)
        for optional in ("bibliography_path", "macros_path"):
            value = work.get(optional)
            if value and value != previous.get(optional):
                accessible(proposed.authorized(value), value)
    # Papers already analyzed in full lose their detailed summary and leave the concept
    # graph; the user must confirm exactly those papers before anything is written.
    previous = set(config.data.get("literature", {}).get("summary_only", []))
    # A skipped paper is not processed at all, so its summary-only choice changes nothing.
    switched = [
        key
        for key in data.get("literature", {}).get("summary_only", [])
        if key not in previous
        and key not in data.get("literature", {}).get("skip", [])
        and _processed_as(state["papers"].get(key)) == "full"
    ]
    confirmed = request.get("confirm_summary_only", [])
    if not isinstance(confirmed, list):
        raise VaultError("Invalid summary-only confirmation")
    if set(switched) - set(confirmed):
        return {
            "saved": False,
            "confirm_summary_only": summary_only_impact(config, state, switched),
        }
    config_text = _text(config.root, "config.yaml")
    works_text = _text(config.root, "works.yaml")
    updated = config_text
    for key in ["zotero", *fields] if update_collection else fields:
        if config_text is None or config.data.get(key) != data[key]:
            updated = replace_yaml_field(updated, key, data[key])
    if yaml.safe_load(updated) != data:
        raise VaultError("Configuration serialization mismatch. Settings were not saved.")
    changes = {}
    if updated != config_text:
        changes["config.yaml"] = updated
    if works != previous_works:
        changes["works.yaml"] = replace_yaml_field(works_text, "works", works)
    if request["plan_token"] != _token(config.root):
        raise VaultError("Configuration changed while validating settings. Reload and try again.")
    if changes:
        commit(config.root, changes)
    return inspect_project(proposed, list_collections=False)
