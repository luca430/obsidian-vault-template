"""Validated Zotero and personal-work setup without running synchronization."""

import subprocess
from copy import deepcopy

import yaml

from .config import KEY, Config, load_yaml, tagged_summary_only
from .dashboard import render
from .documents import bibliographic, short_label
from .paths import accessible, local_path
from .recipes import OCR_RUN_SETTINGS
from .settings_yaml import replace_yaml_field
from .sources import ocr_diagnostics, ocr_languages
from .storage import VaultError, commit, digest, inside, replace_section
from .store import Store, load_state
from .zotero import Zotero

# Which items are read: in full, only their opening pages, or never.
CHOICES = ("full", "summary_only", "skip")


def _text(root, filename):
    path = inside(root, filename)
    return path.read_text(encoding="utf-8") if path.exists() else None


def _token(root):
    return digest([_text(root, "config.yaml"), _text(root, "works.yaml")])


def _literature(config, live, collection=None, subcollections=False):
    """Items to choose from, with how each one is read now.

    Live: the collection in Zotero as it is, or another collection the user is looking at
    before saving it. Otherwise, or when Zotero cannot be reached, the items already read.
    """
    documents = {
        k.partition(":")[2]: r
        for k, r in load_state(config.root)["documents"].items()
        if r["kind"] == "literature"
    }
    z = dict(config.zotero)
    if collection:
        z.update(collection_key=collection, include_subcollections=subcollections)
    if not KEY.fullmatch(str(z.get("collection_key", ""))):
        return [], "none", None
    if live:
        source = Config.load(
            config.root, data_override={**config.data, "zotero": z}, allow_unconfigured=True
        )
        try:
            members, _ = Zotero(source).members()
        except (VaultError, OSError, ValueError) as exc:
            error = str(exc)
        else:
            library = z.get("library", "users/0")
            rows = []
            for key, item in members.items():
                metadata = bibliographic(key, item, library)
                rows.append(
                    {
                        "key": key,
                        "title": metadata["title"],
                        "byline": short_label(metadata),
                        "tagged": tagged_summary_only(item),
                        "read_as": _read_as(documents.get(key)),
                    }
                )
            return sorted(rows, key=_by_title), "zotero", None
    else:
        error = None
    rows = [
        {
            "key": key,
            "title": r["title"],
            "byline": r["label"],
            "tagged": False,
            "read_as": _read_as(r),
        }
        for key, r in documents.items()
        if not r.get("withdrawn")
    ]
    return sorted(rows, key=_by_title), "vault", error


def _by_title(row):
    return row["title"].casefold(), row["key"]


def _read_as(record):
    if not record or record["status"] != "read" or record.get("withdrawn"):
        return None
    return "summary_only" if record["role"] == "overview" else "full"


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
    """Documents that had pages without native text when they were read."""
    rows = [
        {
            "key": key,
            "title": r["title"],
            "missing_pages": r.get("missing_pages", 0),
            "ocr_pages": r.get("ocr_pages", 0),
        }
        for key, r in state["documents"].items()
        if r.get("missing_pages") or r.get("ocr_pages")
    ]
    return sorted(rows, key=_by_title)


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


def inspect_project(
    config,
    library=None,
    *,
    list_collections=True,
    list_literature=False,
    collection=None,
    subcollections=False,
):
    token = _token(config.root)
    config = Config.load(config.root, allow_unconfigured=True)
    identity = load_state(config.root)["identity"]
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
    literature, literature_source, literature_error = _literature(
        probe, list_literature, collection, subcollections
    )
    if token != _token(config.root):
        raise VaultError("Configuration changed while loading project settings. Try again.")
    return {
        "plan_token": token,
        "main_question": config.main_question,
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
        **{k: config.data.get("literature", {}).get(k, []) for k in CHOICES},
        "include_new": config.include_new,
        "literature": literature,
        "literature_source": literature_source,
        "literature_error": literature_error,
        "ocr": {k: config.ocr[k] for k in OCR_RUN_SETTINGS},
        "ocr_check": _ocr_check(config.ocr),
        "ocr_documents": _ocr_documents(load_state(config.root)),
    }


def _home(config):
    """Home.md with the new main question, or None when it has no status section."""
    text = _text(config.root, "Home.md")
    try:
        return text and replace_section(text, "dashboard", render(Store(config)))
    except VaultError:
        return None


def save_project(config, request):
    required = {"plan_token", "source_roots", "works"}
    if (
        not isinstance(request, dict)
        or set(request) - {"main_question", "zotero", *CHOICES, "include_new", "ocr"} != required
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
    if "main_question" in request:
        question = request["main_question"]
        if not isinstance(question, str):
            raise VaultError("The main question must be a text")
        question = " ".join(question.split())
        if question != config.main_question:
            data["project"] = {"main_question": question}
            fields.append("project")
    literature = dict(data.get("literature", {}))
    for field in CHOICES:
        if field in request:
            keys = request[field]
            if not isinstance(keys, list) or any(not isinstance(key, str) for key in keys):
                raise VaultError(f"literature.{field} must be a list of Zotero item keys")
            literature[field] = list(dict.fromkeys(keys))
    if "include_new" in request:
        literature["include_new"] = request["include_new"]
    if literature != data.get("literature", {}):
        data["literature"] = literature
        fields.append("literature")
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
    identity = load_state(config.root)["identity"]
    if identity not in (None, proposed.identity):
        raise VaultError(
            "This initialized vault is tied to its Zotero collection. Use a separate vault for another collection."
        )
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
        macros = work.get("macros_path")
        if macros and macros != previous.get("macros_path"):
            accessible(proposed.authorized(macros), macros)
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
    if "project" in fields and (home := _home(proposed)) is not None:
        changes["Home.md"] = home
    if request["plan_token"] != _token(config.root):
        raise VaultError("Configuration changed while validating settings. Reload and try again.")
    if changes:
        commit(config.root, changes)
    return inspect_project(proposed, list_collections=False)
