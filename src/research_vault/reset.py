"""Start over: remove what synchronization produced, after a verified backup.

Removes the notes the tool generated, and the pipeline's readings, reviews and state, and
optionally the cache of agent outputs. The generated status section of Home.md is cleared
(and backed up). It never touches personal notes, leads, fields and topics, which are
the user's, nor settings, agent instructions, manuscript sources or Zotero. A preview
lists everything first; execution requires the preview's token, a clean tracked Git tree
and a verified ZIP backup of every removed file.
"""

from __future__ import annotations

import re
from types import SimpleNamespace

from .backup import checkpoint
from .dashboard import render
from .entries import ADDITIONS, CONNECTIONS, MANAGED_END, MANAGED_START, properties, read_notes
from .operations import INDEX
from .storage import VaultError, atomic, digest, inside, now, read_json, replace_section
from .store import body, initial_state

# Pipeline entries that survive a reset: history, backups, the lock and pending requests.
KEEP = {"logs", "backups", "run.lock", "cancel", ".gitkeep"}
REQUEST = re.compile(r"(settings|review|link)-request-[a-f0-9]{32}\.json")


def additions(text: str) -> str:
    """What the user wrote outside the generated section."""
    outside = re.sub(
        rf"{re.escape(MANAGED_START)}.*?{re.escape(MANAGED_END)}", "", body(text), flags=re.S
    )
    return " ".join(outside.replace(ADDITIONS.strip(), "").split())


def generated(text: str) -> bool:
    return properties(text).get("generated") is True


def linked(text: str) -> bool:
    return "[[" in text.partition(f"\n{CONNECTIONS}\n")[2]


def completed(root, name: str) -> bool:
    try:
        return read_json(inside(root, name)).get("status") == "completed"
    except (VaultError, AttributeError):
        return False


def files_under(root, folder: str) -> list[str]:
    base = inside(root, folder)
    if not base.exists():
        return []
    return sorted(
        p.relative_to(root).as_posix()
        for p in base.rglob("*")
        if p.is_file() and p.name != ".gitkeep"
    )


def stamp(root, name: str) -> list[int]:
    """Size and modification time: enough to notice an edit, without reading the file.

    Reading thousands of files is slow on some filesystems (a Windows drive under WSL).
    The backup still records and verifies the SHA-256 of every file it removes.
    """
    info = inside(root, name).stat()
    return [info.st_size, info.st_mtime_ns]


def plan(pipeline, keep_cache: bool = False) -> dict:
    """What a reset would remove; changes nothing."""
    return survey(pipeline, keep_cache)[0]


def survey(pipeline, keep_cache: bool) -> tuple[dict, list[str]]:
    root = pipeline.root
    pipeline.progress("Listing what a reset removes")
    if inside(root, ".pipeline/transaction.json").exists():
        raise VaultError("An interrupted transaction exists; run Update once to recover it first")
    notes = read_notes(root)
    produced = sorted(n for n, t in notes.items() if generated(t))
    pipeline_files = []
    base = inside(root, ".pipeline")
    for entry in sorted(base.iterdir()) if base.exists() else []:
        name = entry.relative_to(root).as_posix()
        if (
            entry.name in KEEP
            or REQUEST.fullmatch(entry.name)
            or (keep_cache and entry.name == "cache")
            # Derived from the receipts and rewritten by any status: always removed
            # by execute(), so a status between preview and reset keeps the token.
            or name == INDEX
        ):
            continue
        found = files_under(root, name) if entry.is_dir() else [name]
        if keep_cache and entry.name == "operations":
            # Cached outputs are found through their completed task receipts; keep
            # those, and drop failed or unfinished ones so nothing old is retried.
            found = [f for f in found if not completed(root, f)]
        pipeline_files += found
    files = produced + pipeline_files
    return {
        "keep_cache": keep_cache,
        "generated_notes": produced,
        "pipeline_files": len(pipeline_files),
        "files": len(files),
        # Edits outside the generated sections: removed too, but recoverable from the backup.
        "notes_with_your_additions": [n for n in produced if additions(notes[n])],
        # Approved links Python added to your own notes; they are left in place.
        "personal_notes_with_links": sorted(
            n for n, t in notes.items() if not generated(t) and linked(t)
        ),
        "plan_token": digest(
            {"keep_cache": keep_cache, "files": {f: stamp(root, f) for f in files}}
        ),
    }, files


def fresh_home(pipeline) -> str | None:
    """Home.md with its generated status rewritten for an empty vault; your sections stay.

    None when there is no Home.md or it has no generated status section to rewrite.
    """
    path = inside(pipeline.root, "Home.md")
    if not path.is_file():
        return None
    empty = SimpleNamespace(
        config=pipeline.config, state=initial_state(), documents={}, concepts={}, pending=list
    )
    try:
        return replace_section(path.read_text(encoding="utf-8"), "dashboard", render(empty))
    except VaultError:
        return None


def execute(pipeline, plan_token: str | None, keep_cache: bool = False) -> dict:
    current, files = survey(pipeline, keep_cache)
    if plan_token != current["plan_token"]:
        raise VaultError("The vault changed after the preview; preview the reset again")
    home = fresh_home(pipeline)
    changes = {name: None for name in files}
    if home is not None:
        changes["Home.md"] = home
    # Refuses on a dirty tracked tree; verifies every file in the ZIP before deleting.
    backup = checkpoint(pipeline.root, changes, pipeline.progress)
    pipeline.progress("Deleting", reason=f"{len(files)} files")
    for name in files:
        inside(pipeline.root, name).unlink(missing_ok=True)
    if home is not None:
        # Otherwise the dashboard keeps describing the vault that was just removed.
        atomic(inside(pipeline.root, "Home.md"), home)
    inside(pipeline.root, INDEX).unlink(missing_ok=True)
    base = inside(pipeline.root, ".pipeline")
    for directory in sorted(
        (p for p in base.rglob("*") if p.is_dir()), key=lambda p: -len(p.parts)
    ):
        if directory.relative_to(base).parts[0] not in KEEP and not any(directory.iterdir()):
            directory.rmdir()
    result = {**current, "deleted": len(files), "backup": backup, "reset_at": now()}
    result.pop("plan_token")
    pipeline.log("reset", result)
    return result
