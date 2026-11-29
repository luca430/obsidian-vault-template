"""Validated Zotero and personal-work setup without running synchronization."""

from copy import deepcopy

import yaml

from .config import Config, load_yaml
from .paths import accessible, local_path
from .pipeline import STATE, Pipeline, initial_state
from .storage import VaultError, commit, digest, inside, read_json
from .zotero import Zotero


def _text(root, filename):
    path = inside(root, filename)
    return path.read_text(encoding="utf-8") if path.exists() else None


def _token(root):
    return digest([_text(root, "config.yaml"), _text(root, "works.yaml")])


def _saved_identity(root):
    state = read_json(inside(root, STATE), initial_state())
    if not isinstance(state, dict) or state.get("schema") not in (1, 2):
        raise VaultError(
            "Unsupported vault state. Restore matching code or recover the state first."
        )
    return state.get("identity")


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


def inspect_project(config, library=None, *, list_collections=True):
    token = _token(config.root)
    config = load_project_config(config.root)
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
    }


def _replace_field(text, key, value):
    """Replace an entire top-level YAML field while preserving neighboring settings."""
    field = yaml.safe_dump({key: value}, sort_keys=False, allow_unicode=True)
    if text is None:
        return field
    node = yaml.compose(text)
    if not isinstance(node, yaml.MappingNode) or node.flow_style:
        return yaml.safe_dump(
            {**yaml.safe_load(text), key: value}, sort_keys=False, allow_unicode=True
        )
    keys = [index for index, (name, _) in enumerate(node.value) if name.value == key]
    if len(keys) > 1:
        raise VaultError(f"Duplicate {key} fields")
    if not keys:
        end = node.end_mark.index
        prefix = text[:end]
        return prefix.rstrip("\n") + "\n" + field + text[end:]
    index = keys[0]
    name, old = node.value[index]
    start = name.start_mark.index - name.start_mark.column
    end = old.end_mark.index
    if old.end_mark.column:
        end = text.find("\n", end)
        end = len(text) if end < 0 else end + 1
    else:
        for line in reversed(text[start:end].splitlines(keepends=True)):
            if line.strip() and not line.lstrip().startswith("#"):
                break
            end -= len(line)
    return text[:start] + field + text[end:]


def save_project(config, request):
    if not isinstance(request, dict) or set(request) != {
        "plan_token",
        "zotero",
        "source_roots",
        "works",
    }:
        raise VaultError("Invalid project settings request")
    if request["plan_token"] != _token(config.root):
        raise VaultError("Configuration changed. Reload project settings before saving.")
    config = load_project_config(config.root)
    z = request["zotero"]
    if not isinstance(z, dict) or set(z) != {"library", "collection_key", "include_subcollections"}:
        raise VaultError("Choose a Zotero library and collection")
    if not isinstance(z["collection_key"], str):
        raise VaultError("Choose a Zotero collection")
    data = deepcopy(config.data)
    data["zotero"] = {**config.zotero, **z}
    data["source_roots"] = request["source_roots"]
    proposed = Config.load(config.root, data_override=data)
    identity = _saved_identity(config.root)
    if identity not in (None, proposed.identity):
        raise VaultError(
            "This initialized vault is tied to its Zotero collection. Use a separate vault for another collection."
        )
    state = Pipeline(proposed).state()
    if state["identity"] is None or proposed.identity != config.identity:
        if z["collection_key"] not in {row["key"] for row in _collections(proposed)}:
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
        bib = work.get("bibliography_path")
        if bib and bib != previous.get("bibliography_path"):
            accessible(proposed.authorized(bib), bib)
    config_text = _text(config.root, "config.yaml")
    works_text = _text(config.root, "works.yaml")
    updated = config_text
    for key in ("zotero", "source_roots"):
        if config_text is None or config.data.get(key) != data[key]:
            updated = _replace_field(updated, key, data[key])
    if yaml.safe_load(updated) != data:
        raise VaultError("Configuration serialization mismatch. Settings were not saved.")
    changes = {}
    if updated != config_text:
        changes["config.yaml"] = updated
    if works != previous_works:
        changes["works.yaml"] = _replace_field(works_text, "works", works)
    if request["plan_token"] != _token(config.root):
        raise VaultError("Configuration changed while validating settings. Reload and try again.")
    if changes:
        commit(config.root, changes)
    return inspect_project(proposed, list_collections=False)


def load_project_config(root):
    if _text(root, "config.yaml") is None:
        return Config.load(root, data_override={}, allow_unconfigured=True)
    return Config.load(root, allow_unconfigured=True)
