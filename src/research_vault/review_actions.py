"""Single-review actions for the review window.

The window sets a review's decision, records a revision as done, and drafts or
applies the edit for a revision on a generated note. Every action validates the
registered review first. An edit is written only by an explicit apply of the exact
draft the user saw, and only inside a generated note's managed section: personal
notes and user-editable sections are never written.
"""

from __future__ import annotations

import difflib
import re
from array import array
from copy import deepcopy
from functools import lru_cache

from .agents import LIGATURES, no_edges, plain_quote, quote_in_pages, source_normalized
from .notes import BROKEN_LINK, read_notes, references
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
# Verification warnings listed per claim review; the count covers the rest.
SHOWN_WARNINGS = 50
# Occurrences of one passage listed in the window; more are rarely useful.
SHOWN_OCCURRENCES = 5
WARNING_TEXT = {
    "source_quote_not_found": "The quote was not found in the extracted text of the cited page.",
}


def clip(text: str, limit: int = CLIP) -> str:
    return text if len(text) <= limit else text[:limit] + " …"


def line_of(text: str, offset: int) -> int:
    """1-based line of a character offset, counted in the whole file as editors do."""
    return text.count("\n", 0, offset) + 1


# Runs of whitespace or of other characters; \s matches exactly what str.isspace does.
RUNS = re.compile(r"\s+|\S+")
LIGATURE_CHARACTERS = re.compile("[\ufb00-\ufb06]")


@lru_cache(maxsize=32)
def folded(text: str) -> tuple[str, array]:
    """The note with whitespace runs collapsed and ligatures spelled out, plus the
    offset in the note of each folded character.

    Several reviews quote the same note, so each note is folded once per load.
    """
    parts, origin = [], array("q")
    for run in RUNS.finditer(text):
        start, chunk = run.start(), run.group()
        if chunk[0].isspace():
            if parts:
                parts.append(" ")
                origin.append(start)
        elif not LIGATURE_CHARACTERS.search(chunk):
            parts.append(chunk)
            origin.extend(range(start, run.end()))
        else:
            for index, character in enumerate(chunk, start):
                part = character.translate(LIGATURES)
                parts.append(part)
                origin.extend([index] * len(part))
    return "".join(parts), origin


def passage_lines(text: str, passage: str) -> list[list[int]]:
    """First and last line of each place where the passage occurs in the note.

    Matching ignores whitespace and typographic ligatures, as quote verification
    does, so a quote that runs across a line break is still found.
    """
    expected = source_normalized(plain_quote(passage))
    if not expected:
        return []
    haystack, origin = folded(text)
    found = []
    start = haystack.find(expected)
    while start != -1 and len(found) < SHOWN_OCCURRENCES:
        found.append(
            [line_of(text, origin[start]), line_of(text, origin[start + len(expected) - 1])]
        )
        start = haystack.find(expected, start + len(expected))
    return found


def revision_locations(payload: dict, notes: dict[str, str]) -> list[dict]:
    """Where the issue a revision raises sits in the current notes, by line.

    Lines are found anew on every load, so they follow later edits; a passage that
    is no longer in the note is listed without lines.
    """
    locations = []
    if payload["reason"].startswith(BROKEN_LINK) and payload["note"] in notes:
        raw, text = payload["reason"].removeprefix(BROKEN_LINK), notes[payload["note"]]
        lines = [
            [line_of(text, ref.start), line_of(text, ref.end - 1)]
            for ref in references(text, payload["note"], notes)
            if ref.target is None and ref.raw == raw
        ]
        locations.append(
            {"note": payload["note"], "quote": raw, "lines": lines[:SHOWN_OCCURRENCES]}
        )
    # The revised note first, then the other notes the evidence quotes.
    evidence = sorted(payload.get("evidence", []), key=lambda e: e["note"] != payload["note"])
    for item in evidence:
        text = notes.get(item["note"])
        locations.append(
            {
                "note": item["note"],
                "quote": clip(plain_quote(item["quote"]), 600),
                "lines": [] if text is None else passage_lines(text, item["quote"]),
            }
        )
    return locations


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


def review_summary(record: dict, notes: dict[str, str], pid: str = "") -> dict:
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
        kind = editable_kind(notes, payload["note"])
        current = (
            draft
            and kind is not None
            and draft["note"] == payload["note"]
            and digest(notes[payload["note"]]) == draft["note_digest"]
        )
        return {
            "note": payload["note"],
            "reason": clip(payload["reason"]),
            "suggestion": clip(payload["suggestion"]),
            "locations": revision_locations(payload, notes),
            "editable": kind is not None,
            "has_draft": bool(draft),
            # The window shows the rewrite and lets the user change each new passage;
            # the originals stay in Python and are matched exactly when applied.
            "draft": {
                "token": draft_token(pid, draft),
                "explanation": clip(draft["explanation"]),
                "persistence": PERSISTENCE[kind],
                "edits": [
                    {
                        "original": clip(e["original"]),
                        "replacement": e["replacement"],
                        "lines": passage_lines(notes[payload["note"]], e["original"]),
                    }
                    for e in draft["edits"]
                ],
            }
            if current
            else None,
            "draft_stale": bool(draft) and not current,
        }
    if kind == "claim":
        warnings = payload.get("validation_warnings", [])
        pages = record.get("claim_context", {}).get("pages", [])
        return {
            "note": payload["note"],
            "title": payload["draft"]["title"],
            "warnings": len(warnings),
            "warning_details": [claim_warning(w, pages) for w in warnings[:SHOWN_WARNINGS]],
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


def claim_warning(warning: dict, pages: list[dict]) -> dict:
    """One verification warning with the cited page's closest passage, for the reviewer.

    The passage is located by text similarity only, to help a human compare the quote
    with the source; it is never treated as evidence.
    """
    evidence = warning.get("evidence", {})
    cited = [
        p
        for p in pages
        if p.get("source") == evidence.get("source")
        and p.get("locator") == evidence.get("locator")
        and p.get("text", "").strip()
    ]
    quote = evidence.get("quote", "")
    found = bool(cited) and quote_in_pages(quote, cited)
    return {
        "code": warning.get("code", ""),
        "message": WARNING_TEXT.get(warning.get("code", ""), warning.get("reason", "")),
        "source": evidence.get("source", ""),
        "locator": evidence.get("locator", ""),
        "quote": clip(plain_quote(quote), 1000),
        # The current check accepts the quote, for example after a matching fix.
        "found_now": found,
        "closest": "" if found or not cited else closest_passage(quote, cited),
    }


def closest_passage(quote: str, pages: list[dict]) -> str:
    """The run of words on the cited pages that most resembles the quote, if any does."""
    expected = source_normalized(plain_quote(quote))
    size = len(expected.split())
    best, passage = 0.5, ""  # Below this similarity nothing on the page is shown.
    for page in pages:
        words = source_normalized(page["text"]).split()
        for start in range(max(1, len(words) - size + 1)):
            candidate = " ".join(words[start : start + size])
            matcher = difflib.SequenceMatcher(None, expected, candidate, autojunk=False)
            if matcher.real_quick_ratio() <= best or matcher.quick_ratio() <= best:
                continue
            ratio = matcher.ratio()
            if ratio > best:
                best, passage = ratio, candidate
    return clip(passage, 1000)


def draft_token(pid: str, draft: dict) -> str:
    return digest([pid, draft])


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


def keep_reasoned(pipeline, state: dict, notes: dict, changes: dict) -> None:
    """A reviewed edit is the outcome of reasoning, not new input for it.

    When the note was fully reasoned before the edit, its edited text counts as
    reasoned too, so the next sync does not run linking, synthesis and maintenance
    again on text the user has just reviewed (which would otherwise produce fresh
    reviews about the reviewed wording). The concept index still refreshes it.
    """
    from .recipes import reasoning_recipe
    from .scientific import scientific_text

    if state.get("graph_recipe") != reasoning_recipe(pipeline.config):
        return
    done = state.get("graph_notes") or {}
    for name, text in changes.items():
        if (
            name in notes
            and text is not None
            and done.get(name) == digest(scientific_text(notes[name]))
        ):
            done[name] = digest(scientific_text(text))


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
        "plan_token": draft_token(pid, draft),
    }


def apply_edit(pipeline, pid: str, plan_token: str | None) -> dict:
    state, _, record = start(pipeline, pid, {"revision"})
    draft = record.get("edit_draft")
    if not draft:
        raise VaultError("Draft the edit first")
    if plan_token != draft_token(pid, draft):
        raise VaultError("The edit draft changed; review the new draft before applying it")
    notes = read_notes(pipeline.root)
    target = draft["note"]
    if editable_kind(notes, target) is None or digest(notes[target]) != draft["note_digest"]:
        raise VaultError(f"{target} changed after the draft; draft the edit again")
    changes = {target: apply_edits(notes[target], draft["edits"])}
    keep_reasoned(pipeline, state, notes, changes)
    result = finish(pipeline, state, pid, changes, "edited")
    return {**result, "note": target}


# Choices made in the review window, applied together by one command.
CHOICES = {
    "approve": "approved",
    "reject": "rejected",
    "pending": "pending",
    "done": None,
    "dismiss": "rejected",
    "rewrite": None,
    "draft": None,
    "redraft": None,
    "refresh": None,
}
MAX_CHOICES = 500


def read_request(request: object) -> tuple[list[dict], list[dict]]:
    """Validate the window's request; it is data from the plugin, never instructions."""
    if not isinstance(request, dict) or set(request) - {"choices", "consolidations"}:
        raise VaultError("Invalid review request")
    choices, groups = request.get("choices", []), request.get("consolidations", [])
    if not isinstance(choices, list) or not isinstance(groups, list):
        raise VaultError("Invalid review request")
    if len(choices) + len(groups) > MAX_CHOICES:
        raise VaultError("Too many review choices in one request")
    seen = set()
    for choice in choices:
        if (
            not isinstance(choice, dict)
            or set(choice) - {"id", "action", "token", "replacements"}
            or not isinstance(choice.get("id"), str)
            or len(choice["id"]) != 24
            or any(c not in "0123456789abcdef" for c in choice["id"])
            or choice.get("action") not in CHOICES
            or choice["id"] in seen
        ):
            raise VaultError("Invalid review choice")
        seen.add(choice["id"])
        if choice["action"] == "rewrite":
            replacements = choice.get("replacements")
            if not isinstance(choice.get("token"), str) or not (
                isinstance(replacements, list) and all(isinstance(r, str) for r in replacements)
            ):
                raise VaultError("A rewrite needs its draft token and replacement passages")
    for group in groups:
        if (
            not isinstance(group, dict)
            or set(group) - {"id", "merge", "separate"}
            or not isinstance(group.get("id"), str)
            or not isinstance(group.get("merge", False), bool)
            or not isinstance(group.get("separate", False), bool)
            or (group.get("merge") and group.get("separate"))
        ):
            raise VaultError("Invalid concept group choice")
    return choices, groups


def rewrite(pid: str, record: dict, choice: dict, notes: dict, changes: dict) -> str:
    """The reviewed draft's edits, with the user's version of each new passage."""
    draft = record.get("edit_draft")
    if not draft or choice["token"] != draft_token(pid, draft):
        raise VaultError("The rewrite changed after you saw it; review the new draft")
    target = draft["note"]
    if editable_kind(notes, target) is None or digest(notes[target]) != draft["note_digest"]:
        raise VaultError(f"{target} changed after the draft; draft the rewrite again")
    if len(choice["replacements"]) != len(draft["edits"]):
        raise VaultError("The rewrite has a different number of passages than its draft")
    for replacement in choice["replacements"]:
        # Generated sections never hold links: graph edges come only from approved reviews.
        no_edges(replacement)
    edits = [
        {"original": e["original"], "replacement": r}
        for e, r in zip(draft["edits"], choice["replacements"])
    ]
    # Several rewrites of one note apply in turn; each passage must still occur once.
    changes[target] = apply_edits(changes.get(target, notes[target]), edits)
    return target


def batch(pipeline, request: object) -> dict:
    """Apply the window's choices: decisions in one transaction, then requested drafts,
    refreshes and concept comparisons, then a preview of the approvals to apply."""
    choices, groups = read_request(request)
    results = []
    state = deepcopy(pipeline.state())
    pipeline.baseline(state)
    reviews = read_reviews(pipeline.root, state["proposals"])
    notes = read_notes(pipeline.root)
    changes, approved = {}, []
    for choice in choices:
        pid, action = choice["id"], choice["action"]
        if action in {"draft", "redraft", "refresh"}:
            continue
        try:
            record = active_record(state, pid)
            kind = record["kind"]
            if kind == "removal":
                raise VaultError("Decide removals in the review note")
            if (action in {"done", "dismiss", "rewrite"}) != (kind == "revision") and not (
                kind == "revision" and action == "pending"
            ):
                raise VaultError(f"{action} does not apply to a {kind} review")
            if kind == "revision" and action == "approve":
                raise VaultError("A revision is marked done, not approved")
            if action == "approve" and reviews[pid].get("revision") is not None:
                raise VaultError("This review requests a revision; Sync registers it first")
            local = dict(changes)
            outcome = None
            if action == "rewrite":
                outcome = "edited"
                rewrite(pid, record, choice, notes, local)
            elif action == "done":
                outcome = "done"
            set_status(pipeline.root, record, local, "approved" if outcome else CHOICES[action])
            if outcome:
                record.update(applied=True, applied_at=now(), revision_outcome=outcome)
            changes = local
            if action == "approve":
                approved.append(pid)
            results.append({"id": pid, "action": action, "ok": True})
        except VaultError as exc:
            results.append({"id": pid, "action": action, "ok": False, "error": str(exc)})
    if changes or any(r["ok"] for r in results):
        keep_reasoned(pipeline, state, notes, changes)
        pipeline.save(state, changes)
    for choice in choices:
        pid, action = choice["id"], choice["action"]
        if action not in {"draft", "redraft", "refresh"}:
            continue
        try:
            if action == "refresh":
                outcome = pipeline.refresh_review(pid)
                results.append({"id": pid, "action": action, "ok": True, "result": outcome})
            else:
                draft_edit(pipeline, pid, again=action == "redraft")
                results.append({"id": pid, "action": action, "ok": True})
        except VaultError as exc:
            results.append({"id": pid, "action": action, "ok": False, "error": str(exc)})
    for group in groups:
        action = "keep-separate" if group.get("separate") else "compare"
        try:
            if group.get("separate"):
                # The user's own decision: recorded directly, without inference.
                outcome = pipeline.keep_concepts_separate(group["id"])
                results.append({"id": group["id"], "action": action, "ok": True, "result": outcome})
            else:
                pipeline.suggest_consolidation(group["id"], merge=group.get("merge", False))
                results.append({"id": group["id"], "action": action, "ok": True})
        except VaultError as exc:
            results.append({"id": group["id"], "action": action, "ok": False, "error": str(exc)})
    report = pipeline.review_status()
    ready = sorted(set(approved) & set(report["ready_ids"]))
    preview = pipeline.apply(dry_run=True, proposal_ids=ready) if ready else None
    if preview:
        preview.pop("readiness", None)
    return {"results": results, "preview": preview, "readiness": report}
