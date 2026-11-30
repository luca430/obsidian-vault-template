"""Single-review actions for the review window.

The window sets a review's decision, records a revision as done, and drafts or
applies the edit for a revision on a generated note. Every action validates the
registered review first. An edit is written only by an explicit apply of the exact
draft the user saw, and only inside a generated note's managed section: personal
notes and user-editable sections are never written.
"""

from __future__ import annotations

import difflib
from copy import deepcopy

from .notes import read_notes
from .reviews import read_reviews
from .storage import VaultError, digest, frontmatter, inside, markdown, now

STATUSES = ("pending", "approved", "rejected")
MANAGED = ("<!-- managed:start -->", "<!-- managed:end -->")
# How long an applied edit lasts in each kind of generated note.
PERSISTENCE = {
    "literature": "The edit lasts until this paper is summarized again (its PDFs or the "
    "summary settings change).",
    "manuscript": "The edit lasts until the manuscript source changes and is summarized "
    "again; correct the manuscript itself if the issue is there.",
    "concept": "The edit stays until you or an approved consolidation change this concept.",
}
CLIP = 4000


def clip(text: str, limit: int = CLIP) -> str:
    return text if len(text) <= limit else text[:limit] + " …"


def managed_span(text: str) -> tuple[int, int]:
    start, end = MANAGED
    if text.count(start) != 1 or text.count(end) != 1 or text.index(end) < text.index(start):
        raise VaultError("Missing or ambiguous managed markers")
    return text.index(start) + len(start), text.index(end)


def editable_kind(notes: dict[str, str], name: str) -> str | None:
    """Kind of a generated note whose managed section Python may edit, else None."""
    text = notes.get(name)
    if text is None:
        return None
    try:
        meta, _ = frontmatter(text)
        managed_span(text)
    except VaultError:
        return None
    kind = meta.get("kind")
    return kind if meta.get("generated") is True and kind in PERSISTENCE else None


def apply_edits(text: str, edits: list[dict]) -> str:
    """Replace each exact, unique, non-overlapping passage of the managed section."""
    start, end = managed_span(text)
    managed = text[start:end]
    spans = []
    for edit in edits:
        original = edit["original"]
        if not original.strip() or managed.count(original) != 1:
            raise VaultError(
                "Each edit must quote a passage that occurs exactly once in the note's "
                f"generated section: {clip(original, 120)!r}"
            )
        index = managed.index(original)
        spans.append((index, index + len(original), edit["replacement"]))
    spans.sort()
    if any(b[0] < a[1] for a, b in zip(spans, spans[1:])):
        raise VaultError("Edits overlap")
    parts, cursor = [], 0
    for first, last, replacement in spans:
        parts += [managed[cursor:first], replacement]
        cursor = last
    parts.append(managed[cursor:])
    return text[:start] + "".join(parts) + text[end:]


def diff(name: str, before: str, after: str) -> str:
    return "".join(
        difflib.unified_diff(
            before.splitlines(True),
            after.splitlines(True),
            fromfile="before/" + name,
            tofile="after/" + name,
        )
    )


def review_summary(record: dict, notes: dict[str, str]) -> dict:
    """What the review window shows for one review, bounded in size."""
    payload, kind = record["payload"], record["kind"]
    if kind == "link":
        concept = payload.get("target_concept") if payload["target"] not in notes else None
        return {
            "source": payload["source"],
            "target": payload["target"],
            "relationship": payload["relationship"],
            "justification": clip(payload["justification"]),
            "new_concept": {"title": concept["title"], "body": clip(concept["body"])}
            if concept
            else None,
        }
    if kind == "revision":
        draft = record.get("edit_draft")
        return {
            "note": payload["note"],
            "reason": clip(payload["reason"]),
            "suggestion": clip(payload["suggestion"]),
            "editable": editable_kind(notes, payload["note"]) is not None,
            "has_draft": bool(draft),
        }
    if kind == "claim":
        return {
            "note": payload["note"],
            "title": payload["draft"]["title"],
            "warnings": len(payload.get("validation_warnings", [])),
        }
    if kind == "consolidation":
        canonical = payload.get("canonical")
        return {
            "operation": payload["operation"],
            "members": payload["members"],
            "canonical": {
                "path": canonical["path"],
                "title": canonical["title"],
                "body": clip(canonical["body"]),
                "aliases": canonical["aliases"],
            }
            if canonical
            else None,
            "explanation": clip(payload["explanation"]),
            "distinctions": clip(payload["distinctions"]),
        }
    return {"note": payload.get("note")}


def active_record(state: dict, pid: str, kinds: set[str] | None = None) -> dict:
    record = state["proposals"].get(pid)
    if (
        not record
        or record.get("archived_at")
        or record["applied"]
        or record.get("superseded_by")
        or record.get("resolution")
    ):
        raise VaultError("This review is no longer active; reopen the review window")
    if kinds and record["kind"] not in kinds:
        raise VaultError(f"This action needs a {' or '.join(sorted(kinds))} review")
    return record


def set_status(root, record: dict, changes: dict, status: str) -> None:
    path = record["path"]
    text = changes.get(path) or inside(root, path).read_text(encoding="utf-8")
    meta, body = frontmatter(text)
    changes[path] = markdown({**meta, "status": status}, body)


def start(pipeline, pid: str, kinds: set[str] | None = None):
    state = deepcopy(pipeline.state())
    pipeline.baseline(state)
    reviews = read_reviews(pipeline.root, state["proposals"])
    return state, reviews, active_record(state, pid, kinds)


def decide(pipeline, pid: str, status: str) -> dict:
    if status not in STATUSES:
        raise VaultError("A decision is pending, approved or rejected")
    state, reviews, record = start(pipeline, pid)
    if record["kind"] == "removal":
        raise VaultError("Decide removals in the review note: they need a decision field")
    if status == "approved" and reviews[pid].get("revision") is not None:
        raise VaultError("This review requests a revision; Sync registers it as a new review")
    changes = {}
    set_status(pipeline.root, record, changes, status)
    pipeline.save(state, changes)
    record = state["proposals"][pid]
    return {"proposal": pid, "status": status, "path": record["path"]}


def finish(pipeline, state: dict, pid: str, changes: dict, outcome: str) -> dict:
    record = state["proposals"][pid]
    set_status(pipeline.root, record, changes, "approved")
    record.update(applied=True, applied_at=now(), revision_outcome=outcome)
    pipeline.save(state, changes)
    return {"proposal": pid, "status": "done", "outcome": outcome}


def done(pipeline, pid: str) -> dict:
    """Record a revision as handled. Advisory revisions never write the target note."""
    state, _, _ = start(pipeline, pid, {"revision"})
    return finish(pipeline, state, pid, {}, "done")


def draft_edit(pipeline, pid: str, again: bool = False) -> dict:
    from .processing import Processor
    from .recipes import reasoning_recipe
    from .runtimes import LLMRunner

    state, _, record = start(pipeline, pid, {"revision"})
    notes = read_notes(pipeline.root)
    target = record["payload"]["note"]
    kind = editable_kind(notes, target)
    if kind is None:
        raise VaultError(
            f"{target} is not a generated note, so it is never edited automatically. "
            "Edit it yourself, then mark this revision done."
        )
    attempt = record.get("edit_attempt", 0) + (1 if again and record.get("edit_draft") else 0)
    first, last = managed_span(notes[target])
    payload = {
        "revision": {k: record["payload"][k] for k in ("note", "reason", "suggestion", "evidence")},
        "target_note": target,
        "note_kind": kind,
        "managed_text": notes[target][first:last],
    }
    if attempt:
        payload["draft_attempt"] = attempt  # A new draft instead of the cached one.
    processor = Processor(
        pipeline.config, pipeline.agent, reasoning_recipe(pipeline.config), pipeline.progress
    )
    if isinstance(pipeline.agent, LLMRunner):
        pipeline.agent.authenticate(["editing"])
    elif hasattr(pipeline.agent, "authenticate"):
        pipeline.agent.authenticate()
    result = processor.run(
        "editing", payload, lambda value: apply_edits(notes[target], value["edits"])
    )
    draft = {
        "note": target,
        "edits": result["edits"],
        "explanation": result["explanation"],
        "note_digest": digest(notes[target]),
        "drafted_at": now(),
    }
    record.update(edit_draft=draft, edit_attempt=attempt)
    pipeline.save(state, {})
    return {
        "proposal": pid,
        "note": target,
        "kind": kind,
        "explanation": draft["explanation"],
        "persistence": PERSISTENCE[kind],
        "diff": diff(target, notes[target], apply_edits(notes[target], draft["edits"])),
        "plan_token": digest([pid, draft]),
    }


def apply_edit(pipeline, pid: str, plan_token: str | None) -> dict:
    state, _, record = start(pipeline, pid, {"revision"})
    draft = record.get("edit_draft")
    if not draft:
        raise VaultError("Draft the edit first")
    if plan_token != digest([pid, draft]):
        raise VaultError("The edit draft changed; review the new draft before applying it")
    notes = read_notes(pipeline.root)
    target = draft["note"]
    if editable_kind(notes, target) is None or digest(notes[target]) != draft["note_digest"]:
        raise VaultError(f"{target} changed after the draft; draft the edit again")
    result = finish(
        pipeline, state, pid, {target: apply_edits(notes[target], draft["edits"])}, "edited"
    )
    return {**result, "note": target}
