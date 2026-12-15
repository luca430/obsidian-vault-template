"""Persistent proposals; only deterministic code may apply user decisions."""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import uuid
import zipfile
from datetime import datetime
from pathlib import Path

from .agents import no_edges, normalized, validate_note_evidence, validate_output, validate_summary
from .identities import (
    registered_relationship_key,
    relationship_identity,
    relationship_key,
    revision_identity,
)
from .notes import (
    bibliography,
    impact,
    new_note,
    references,
    set_analysis,
    summary_content,
    update_note,
    valid_note,
)
from .paths import local_path
from .review_state import capture_dependencies, dependency_text, note_differences
from .sources import usable_pages
from .storage import (
    VaultError,
    VaultFiles,
    digest,
    file_hash,
    frontmatter,
    inside,
    markdown,
    now,
    replace_section,
)

KINDS = {
    "link": "Links",
    "claim": "Revisions",
    "removal": "Removals",
    "revision": "Revisions",
    "consolidation": "Concepts",
}


def proposal(kind: str, payload: dict, registry: dict, notes: dict[str, str], changes: dict) -> str:
    stable_identity = (
        relationship_identity(payload, notes)
        if kind == "link"
        else revision_identity(payload, notes)
        if kind == "revision"
        else None
    )
    if stable_identity and "revised_from" not in payload:
        for existing, record in registry.items():
            if record["kind"] != kind:
                continue
            if (record.get("resolution") or {}).get("code") == "no_longer_orphaned":
                continue  # A note orphaned again is reported again.
            previous = (
                digest(registered_relationship_key(record, notes))
                if kind == "link"
                else record.get("revision_identity") or revision_identity(record["payload"], notes)
            )
            if stable_identity == previous:
                if kind == "link" and record.get("resolution") and not record.get("applied"):
                    return proposal(
                        kind, {**payload, "revised_from": existing}, registry, notes, changes
                    )
                if (
                    kind == "link"
                    and record.get("decision", "pending") == "pending"
                    and not record.get("applied")
                    and payload["target"] not in notes
                    and record["payload"].get("target_concept") != payload.get("target_concept")
                ):
                    continue  # Definitions need a separate comparison; wording is not equivalence.
                record["suppressed_duplicates"] = record.get("suppressed_duplicates", 0) + 1
                return existing
    # Proposal identity remains distinct from the persistent scientific identity.
    identity = (
        {
            **{k: payload[k] for k in ("source", "target", "relationship")},
            "evidence": sorted({(e["note"], normalized(e["quote"])) for e in payload["evidence"]}),
            "target_definition": payload.get("target_concept")
            if payload["target"] not in notes
            else None,
        }
        if kind == "link" and "revised_from" not in payload
        else payload
    )
    pid = digest([kind, stable_identity, identity] if stable_identity else [kind, identity])[:24]
    if pid in registry:
        if registry[pid].get("resolution"):
            # An old duplicate closure must not suppress a new review if the edge disappears.
            return proposal(kind, {**payload, "revised_from": pid}, registry, notes, changes)
        return pid
    no_edges(payload)
    path = f"Reviews/{KINDS[kind]}/{pid}.md"
    meta = {"id": pid, "kind": kind, "proposed_at": now(), "status": "pending", **payload}
    if kind == "removal":
        meta["decision"] = "pending"
    if kind in {"claim", "link"}:
        meta["revision"] = None
    referenced = (
        {payload["source"], payload["target"]}
        if kind == "link"
        else set(payload["dependencies"])
        if kind == "consolidation"
        else {payload["note"]}
    )
    expected = {n: digest(notes[n]) for n in referenced if n in notes}
    registry[pid] = {
        "path": path,
        "payload": payload,
        "payload_hash": digest(payload),
        "expected": expected,
        "applied": False,
        "proposed_at": meta["proposed_at"],
        "kind": kind,
        "editable_revision": kind in {"claim", "link"},
        **({"relationship_identity": stable_identity} if kind == "link" else {}),
        **({"relationship_key": relationship_key(payload, notes)} if kind == "link" else {}),
        **({"revision_identity": stable_identity} if kind == "revision" else {}),
    }
    capture_dependencies(registry[pid], notes)
    changes[path] = markdown(
        meta,
        "\nEdit `status` (pending/approved/rejected) and, for removals, `decision` (pending/flag/delete/keep).\n"
        "Paths and evidence are plain text: no graph edge exists until an approved link is applied.\n"
        "For claims/links, set `revision` to a complete replacement summary/link object and run sync. Python registers a new pending proposal; approve that exact revision afterward. Original payload fields remain immutable.\n"
        + (
            "\n**UNVERIFIED DRAFT — withheld from established notes and conceptual reasoning.**\n"
            if kind == "claim" and payload.get("validation_warnings")
            else "\n**SUMMARY DRAFT FOR YOUR REVIEW — every quote was found on its cited page; "
            "the note changes only when you approve and apply it.**\n"
            if kind == "claim"
            else ""
        )
        + (
            "\nAutomatic validation warnings require human source verification before approval.\n"
            if payload.get("validation_warnings")
            else ""
        )
        + (
            "\nEdit the draft below directly: the note gets your edited text. Once you have "
            "checked the sources, you may also remove the remarks about unverified text.\n"
            if kind == "claim"
            else "Revisions are advisory; edit the source manually after reviewing.\n"
        ),
    )
    return pid


def archive_finalized(root, registry, changes):
    """Stage moves with registry/application updates in the SAME journaled transaction."""
    archived = []
    for pid, record in registry.items():
        if record.get("archived_at"):
            continue
        old = record["path"]
        text = changes.get(old)
        if text is None:
            text = inside(root, old).read_text(encoding="utf-8")
        meta, _ = frontmatter(text)
        record["decision"] = meta["status"]
        bucket = (
            "superseded"
            if record.get("superseded_by")
            else "resolved"
            if record.get("resolution")
            else "approved"
            if record.get("applied")
            else "rejected"
            if meta["status"] == "rejected"
            else None
        )
        if bucket is None:
            continue
        target = f".pipeline/review_history/{bucket}/{pid}.md"
        if inside(root, target).exists():
            raise VaultError(f"Review history destination already exists: {target}")
        record.update(
            path=target,
            original_path=old,
            archived_at=now(),
            application_outcome="applied" if record.get("applied") else bucket,
        )
        changes[target] = text
        changes[old] = None
        archived.append(pid)
    return archived


def link_proposal(
    payload: dict, registry: dict, notes: dict[str, str], changes: dict, warnings=()
) -> str | None:
    validate_output(
        "linking",
        {
            "links": [
                {
                    k: v
                    for k, v in payload.items()
                    if k not in {"validation_warnings", "revised_from"}
                }
            ]
        },
    )
    source, target = payload["source"], payload["target"]
    identity = relationship_identity(payload, notes)
    for record in registry.values():
        if (
            record["kind"] == "consolidation"
            and record.get("applied")
            and any(
                relationship_identity(link, notes) == identity
                for link in record["payload"]["links"]
            )
        ):
            return None
    if not valid_note(source) or not valid_note(target) or source not in notes or source == target:
        raise VaultError("Link proposal has invalid or absent endpoints")
    for endpoint in [source, target]:
        if endpoint in notes and notes[endpoint].startswith("---\n"):
            meta, _ = frontmatter(notes[endpoint])
            if meta.get("kind") == "concept-redirect":
                raise VaultError(
                    f"Concept endpoint was consolidated: {endpoint}; review a revised link to {meta.get('redirect_target')}"
                )
    warnings = [*warnings, *validate_note_evidence(payload["evidence"], notes)]
    # A retrieved fragment may omit an already approved relationship elsewhere in the note.
    if relationship_present(
        notes[source],
        target,
        payload["relationship"],
        source,
        notes,
        allow_untyped="revised_from" not in payload,
    ):
        return
    concept = payload["target_concept"]
    if target not in notes:
        if not target.startswith("Concepts/") or concept is None:
            raise VaultError("Only concept targets can be proposed before they exist")
        # Exact and near-title collisions are surfaced as consolidation candidates.
    elif concept is not None:
        raise VaultError("Existing concept must not be overwritten by a link proposal")
    evidence_notes = {e["note"] for e in payload["evidence"]}
    if source not in evidence_notes or (target in notes and target not in evidence_notes):
        raise VaultError("Conceptual links need evidence from both existing endpoints")
    if warnings:
        payload = {
            **payload,
            "validation_warnings": list({digest(w): w for w in warnings}.values()),
        }
    return proposal("link", payload, registry, notes, changes)


def proposed_endpoints(registry: dict) -> set[str]:
    """Notes touched by any link or consolidation relationship ever proposed, at any status."""
    endpoints = set()
    for record in registry.values():
        payload = record.get("payload") or {}
        if record["kind"] == "link":
            endpoints.update((payload.get("source"), payload.get("target")))
        elif record["kind"] == "consolidation":
            for link in payload.get("links") or []:
                endpoints.update((link.get("source"), link.get("target")))
    endpoints.discard(None)
    return endpoints


def reviewable_revision(revision: dict, notes: dict[str, str]) -> bool:
    """Whether an agent revision may enter the review queue.

    - orphan: dropped. Python owns orphan detection, which knows the pending link
      proposals and reasoning progress that an agent's bounded context lacks.
    - duplicate: reviewable only between notes the user can see. The evidence must
      quote at least two distinct supplied notes, one of them the revised note.
      Other duplicate reports (for example repetition among private registry
      annotations) concern nothing visible.
    Other categories are unaffected.
    """
    category = revision["reason"].partition(":")[0].strip().casefold()
    if category == "orphan":
        return False
    if category != "duplicate":
        return True
    quoted = {e["note"] for e in revision["evidence"] if e["note"] in notes}
    return revision["note"] in quoted and len(quoted) >= 2


def claim_sources_changed(config, context) -> list[str]:
    """Recorded source files of a claim draft whose content no longer matches.

    Manuscript sources must stay inside the configured source_roots. A paper's
    attachment paths were resolved by Python from Zotero during synchronization and
    may live anywhere Zotero keeps files, so only their recorded content is checked.
    """
    changed = []
    for path, expected in context["files"].items():
        if context["category"] == "works":
            current = config.authorized(path)
        else:
            current = local_path(path).resolve()
        if file_hash(current) != expected:
            changed.append(path)
    return changed


def claim_proposal(result, warnings, context, registry, notes, changes, revised_from=None):
    payload = {
        "note": context["note"],
        "draft": result,
        "validation_warnings": warnings,
        "source_fingerprint": context["fingerprint"],
    }
    if revised_from:
        payload["revised_from"] = revised_from
    pid = proposal("claim", payload, registry, notes, changes)
    registry[pid].setdefault("claim_context", context)
    path = registry[pid]["path"]
    if path in changes:
        heading = "Unverified draft for review" if warnings else "Draft for review"
        changes[path] += (
            f"\n## {heading}\n\n{DRAFT_EDIT_HINT}\n\n"
            + summary_content(result, context["pages"], context["metadata"])
        )
    return pid


# Under the draft heading; not part of the draft itself.
DRAFT_EDIT_HINT = (
    "*You may edit the draft below this line. When you approve and apply, the note gets "
    "the draft exactly as it stands here, your edits included.*"
)
DRAFT_HEADING = re.compile(r"^## (?:Unverified draft|Draft) for review[ \t]*$", re.M)


def edited_claim(root, record: dict, changes: dict) -> str | None:
    """The summary draft as the user edited it in the review file, or None if unedited.

    The review file is the user's to edit below the draft heading: their wording,
    including links they typed and verification notes they removed, is what they
    approved. Frontmatter edits stay checked separately by read_reviews.
    """
    path = record["path"]
    text = changes.get(path)
    if text is None:
        text = inside(root, path).read_text(encoding="utf-8")
    _, body = frontmatter(text.replace("\r\n", "\n"))
    headings = list(DRAFT_HEADING.finditer(body))
    if len(headings) != 1:
        raise VaultError(
            f"Review {path}: keep exactly one '## Draft for review' heading above the "
            "summary draft, so the edited draft can be found"
        )
    draft = body[headings[0].end() :].strip()
    draft = draft.removeprefix(DRAFT_EDIT_HINT).strip()
    context = record["claim_context"]
    original = summary_content(record["payload"]["draft"], context["pages"], context["metadata"])
    return None if draft == original.strip() else draft


def revise_proposals(root, registry, reviews, notes, changes):
    """Obsidian edits request a separately registered pending replacement, never approval."""
    for pid, record in list(registry.items()):
        review = reviews.get(pid, {})
        revision = review.get("revision")
        if (
            revision is None
            or record["applied"]
            or record.get("superseded_by")
            or record.get("resolution")
            or review.get("status") == "rejected"
        ):
            continue
        if review.get("status") != "pending":
            raise VaultError(
                "Set a revised proposal to pending and sync before approving its replacement"
            )
        if record["kind"] == "link":
            validate_output("linking", {"links": [revision]})
            replacement = link_proposal({**revision, "revised_from": pid}, registry, notes, changes)
            if replacement is None:
                raise VaultError("Revised relationship already exists")
        elif record["kind"] == "claim":
            context = record["claim_context"]
            validate_output(context["kind"], revision)
            warnings = validate_summary(revision, usable_pages(context["pages"]))
            if {p["source"] for p in usable_pages(context["pages"])} - {
                e["source"] for e in revision["evidence"]
            }:
                raise VaultError("Revised summary must cover every processed source")
            replacement = claim_proposal(revision, warnings, context, registry, notes, changes, pid)
        else:
            continue
        record["superseded_by"] = replacement
        _, body = frontmatter(inside(root, record["path"]).read_text(encoding="utf-8"))
        changes[record["path"]] = markdown(
            {**review, "superseded_by": replacement},
            f"\n**Superseded by {registry[replacement]['path']}. This original proposal cannot apply. Review the replacement separately.**\n"
            + body,
        )


def read_reviews(root: Path, registry: dict) -> dict[str, dict]:
    reviews, files = {}, VaultFiles(root)
    for pid, record in registry.items():
        if record["kind"] not in KINDS:
            raise VaultError(f"Unsupported review kind: {record['kind']}")
        path = files.path(record["path"])
        if path is None:
            raise VaultError(
                f"Registered review is missing: {record['path']}; restore it from backup"
            )
        meta, _ = frontmatter(path.read_text(encoding="utf-8"))
        # Obsidian may unquote this timestamp; PyYAML then returns a datetime.
        # Normalize only this metadata field, preserving all payload checks.
        if isinstance(meta.get("proposed_at"), datetime):
            meta["proposed_at"] = meta["proposed_at"].isoformat()
        permitted = {"id", "kind", "proposed_at", "status", *record["payload"]}
        if record["kind"] == "removal":
            permitted.add("decision")
        if record.get("editable_revision"):
            permitted.add("revision")
        if "superseded_by" in meta:
            permitted.add("superseded_by")
        if record.get("resolution"):
            permitted.add("resolved")
        if (
            set(meta) != permitted
            or meta.get("id") != pid
            or meta.get("kind") != record["kind"]
            or meta.get("proposed_at") != record["proposed_at"]
            or ("superseded_by" in meta and meta["superseded_by"] != record.get("superseded_by"))
            or meta.get("resolved") != record.get("resolution", {}).get("code")
            or digest({k: meta.get(k) for k in record["payload"]}) != record["payload_hash"]
        ):
            raise VaultError(
                f"Review payload was changed: {record['path']}; edit only status/decision or the separate revision field"
            )
        if meta.get("status") not in ("pending", "approved", "rejected"):
            raise VaultError(f"Invalid review status in {record['path']}")
        if record.get("archived_at") and meta.get("status") != record.get("decision"):
            raise VaultError(f"Archived decisions are immutable: {record['path']}")
        if record["kind"] == "removal" and meta.get("decision") not in (
            "pending",
            "flag",
            "delete",
            "keep",
        ):
            raise VaultError(f"Invalid removal decision in {record['path']}")
        reviews[pid] = meta
    return reviews


def counts(reviews: dict[str, dict], registry: dict) -> dict:
    return {
        kind: sum(
            r["kind"] == kind
            and r["status"] == "pending"
            and not registry[pid]["applied"]
            and not registry[pid].get("superseded_by")
            and not registry[pid].get("resolution")
            for pid, r in reviews.items()
        )
        for kind in KINDS
    }


def relationship_present(text, target, relationship, source, notes, *, allow_untyped=True):
    for ref in references(text, source, notes):
        if ref.target == target:
            end = text.find("\n", ref.end) if "\n" in text[ref.end :] else len(text)
            line = text[text.rfind("\n", 0, ref.start) + 1 : end]
            if text[ref.end : end].startswith(f" — {relationship}:"):
                return True
            # A manually authored link already connects these endpoints, with no typed assertion.
            if (
                allow_untyped
                and "(approval " not in line
                and not text[ref.end : end].startswith(" — ")
            ):
                return True
    return False


# Added to a flagged paper's summary; pipeline removes it when the paper returns.
REMOVAL_FLAG = "**Collection status: removed from the active collection.**\n\n"


def checkpoint(root: Path, changes: dict[str, str | None], progress=None) -> str:
    """Require a clean tracked Git tree, then make a verified backup of ALL changed files.

    Generated research is ignored by default, so a Git commit alone cannot recover it.
    A ZIP plus SHA256 manifest protects ignored notes and review/state files as well.
    Each file is read once; progress, when given, hears about every few hundred files.
    """
    try:
        repo = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"],
            cwd=root,
            text=True,
            capture_output=True,
            check=True,
        )
        if Path(repo.stdout.strip()).resolve() != root.resolve():
            raise VaultError("Destructive changes require this vault to be its own Git repository")
        dirty = subprocess.run(
            ["git", "status", "--porcelain", "--untracked-files=no"],
            cwd=root,
            text=True,
            capture_output=True,
            check=True,
        )
        if dirty.stdout.strip():
            raise VaultError("Commit or stash tracked changes before destructive execution")
        head = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=root, text=True, capture_output=True, check=True
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError) as exc:
        raise VaultError("Deletion requires Git and a repository with an initial commit") from exc
    name = f".pipeline/backups/{uuid.uuid4().hex}.zip"
    path = inside(root, name)
    path.parent.mkdir(parents=True, exist_ok=True)
    manifest = {"git_head": head, "created_at": now(), "files": {}}
    total = len(changes)

    def report(stage, done):
        if progress and (done % 500 == 0 or done == total):
            progress(stage, reason=f"{done} of {total} files")

    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as archive:
        for done, item in enumerate(changes, 1):
            source = inside(root, item)
            try:
                data = source.read_bytes()
            except FileNotFoundError:
                manifest["files"][item] = None
            else:
                manifest["files"][item] = hashlib.sha256(data).hexdigest()
                archive.writestr(item, data)
            report("Backing up", done)
        archive.writestr("MANIFEST.json", json.dumps(manifest, indent=2))
    # Reading a member checks its CRC; its SHA-256 must match the file as it was read.
    try:
        with zipfile.ZipFile(path) as archive:
            if json.loads(archive.read("MANIFEST.json")) != manifest:
                raise VaultError("Recovery backup verification failed; deletion refused")
            for done, (item, expected) in enumerate(manifest["files"].items(), 1):
                if (
                    expected is not None
                    and hashlib.sha256(archive.read(item)).hexdigest() != expected
                ):
                    raise VaultError("Recovery backup hash mismatch; deletion refused")
                report("Verifying the backup", done)
    except (zipfile.BadZipFile, KeyError, ValueError) as exc:
        raise VaultError("Recovery backup verification failed; deletion refused") from exc
    return name


def apply_decisions(
    root: Path, state: dict, notes: dict[str, str], reviews: dict
) -> tuple[dict, list[dict], bool]:
    changes: dict[str, str | None] = {}
    previews = []
    destructive = False
    registry = state["proposals"]
    original_notes = dict(notes)
    created_concepts = {}
    concept_approvals = {}
    deletion_targets = {
        r["payload"]["note"]
        for pid, r in registry.items()
        if not r["applied"]
        and r["kind"] == "removal"
        and reviews[pid]["status"] == "approved"
        and reviews[pid]["decision"] == "delete"
    }
    claim_targets = {
        r["payload"]["note"]
        for pid, r in registry.items()
        if r["kind"] == "claim"
        and not r["applied"]
        and not r.get("superseded_by")
        and reviews[pid]["status"] == "approved"
    }
    for pid, r in registry.items():
        if (
            r["applied"]
            or r.get("superseded_by")
            or r.get("resolution")
            or r["kind"] != "link"
            or reviews[pid]["status"] != "approved"
        ):
            continue
        payload = r["payload"]
        endpoints = {payload["source"], payload["target"]}
        if endpoints & deletion_targets:
            raise VaultError(
                "Conflicting approvals: a link endpoint is also approved for deletion; defer one decision"
            )
        if endpoints & claim_targets:
            raise VaultError(
                "Conflicting approvals: apply the claim update first, then review the changed link endpoints again"
            )
        if payload["target"] not in original_notes:
            concept_approvals.setdefault(payload["target"], []).append(r)
    conflicts = []
    for target, records in sorted(concept_approvals.items()):
        if len({digest(r["payload"]["target_concept"]) for r in records}) < 2:
            continue
        conflicts.append(f"Concept note: {target}")
        for r in records:
            payload = r["payload"]
            conflicts.append(
                f"  Review: {r['path']}\n"
                f"    Source: {payload['source']}; relationship: {payload['relationship']}"
            )
    if conflicts:
        raise VaultError(
            "Conflicting definitions for proposed new concept notes:\n"
            + "\n".join(conflicts)
            + "\nOpen the listed review files and set the reviews you want to defer to "
            "status: pending, then retry Apply Reviews. To change a definition, use the "
            "separate revision field and sync before reviewing its new pending replacement."
        )
    for pid, record in registry.copy().items():
        review = reviews[pid]
        if (
            record["applied"]
            or record.get("superseded_by")
            or record.get("resolution")
            or review["status"] != "approved"
        ):
            continue
        if review.get("revision") is not None:
            raise VaultError(
                "Sync the pending revision and approve its registered replacement before apply"
            )
        payload, kind = record["payload"], record["kind"]
        if kind == "removal" and review["decision"] == "pending":
            continue
        if kind == "revision":
            # Advisory acknowledgements authorize no file edits, including after the
            # user has already made the suggested manual revision.
            record["applied"] = True
            record["applied_at"] = now()
            continue
        for difference in note_differences(record, original_notes):
            name = difference["note"]
            raise VaultError(
                f"Stale approval {pid}: {name} changed. Refresh this review and review its replacement.\n"
                + (difference["diff"] or difference["reason"])
            )
        if kind == "consolidation":
            from .consolidations import apply_consolidation

            apply_consolidation(root, pid, record, state, notes, reviews, changes)
        elif kind == "claim":
            context = record["claim_context"]
            target = payload["note"]
            current = state[context["category"]].get(context["key"], {})
            if (
                current.get("fingerprint") != context["fingerprint"]
                or current.get("claim_review") != pid
                or (context["category"] == "papers" and context["key"] not in state["membership"])
            ):
                raise VaultError(
                    "Stale claim approval: source processing changed; review the current draft"
                )
            if target in notes and target not in record["expected"]:
                raise VaultError("Stale claim approval: destination appeared after proposal")
            edited = edited_claim(root, record, changes)
            if edited is not None:
                # The user's own wording, verification notes included, replaces the draft.
                content = f"Human-reviewed draft (approval {pid}), edited by the reviewer.\n\n"
                content += edited
            else:
                content = summary_content(payload["draft"], context["pages"], context["metadata"])
                content = (
                    "Human-reviewed draft (approval "
                    + pid
                    + (
                        "). Automatic verification warnings remain in the review record.\n\n"
                        if payload.get("validation_warnings")
                        else ").\n\n"
                    )
                    + content
                )
            notes[target] = update_note(
                notes.get(target),
                context["identity"],
                context["kind"],
                payload["draft"]["title"],
                content,
                edited=edited is not None,
            )
            record["edited_by_reviewer"] = edited is not None
            if context["kind"] == "literature":
                notes[target] = bibliography(
                    notes[target],
                    context["key"],
                    context["metadata"]["zotero"],
                    context.get("library", "users/0"),
                )
                notes[target] = set_analysis(notes[target], context.get("analysis"))
            changes[target] = notes[target]
            current.update(claim_review_status="approved", processed=True)
        elif kind == "link":
            source, target = payload["source"], payload["target"]
            for endpoint in [source, target]:
                if endpoint in notes and notes[endpoint].startswith("---\n"):
                    meta, _ = frontmatter(notes[endpoint])
                    if meta.get("kind") == "concept-redirect":
                        raise VaultError(
                            f"Concept endpoint was consolidated: {endpoint}; review a revised link to {meta.get('redirect_target')}"
                        )
            if source not in notes:
                raise VaultError("Approved source no longer exists")
            warnings = validate_note_evidence(payload["evidence"], original_notes)
            recorded = {digest(w) for w in payload.get("validation_warnings", [])}
            if any(digest(w) not in recorded for w in warnings):
                raise VaultError(
                    "Supporting evidence changed; reject this proposal and review a new proposal with current validation warnings"
                )
            concept = payload["target_concept"]
            if target in notes and target not in record["expected"]:
                identical = False
                if concept:
                    try:
                        meta, _ = frontmatter(notes[target])
                        identical = (
                            meta.get("generated") is True
                            and meta.get("kind") == "concept"
                            and dependency_text(notes[target])
                            == dependency_text(
                                new_note(meta["id"], "concept", concept["title"], concept["body"])
                            )
                        )
                    except (VaultError, KeyError):
                        pass
                if not identical and (
                    target not in created_concepts or created_concepts[target] != concept
                ):
                    raise VaultError(
                        f"Proposed new concept already appeared: {target}. "
                        f"Review: {record['path']} (source: {source}; "
                        f"relationship: {payload['relationship']}). "
                        "Review the existing note and use the separate revision field to "
                        "request a replacement; set status: pending and sync before "
                        "approving the replacement."
                    )
            if target not in notes:
                concept = payload["target_concept"]
                if not concept or not target.startswith("Concepts/"):
                    raise VaultError("Approved target no longer exists")
                notes[target] = new_note(
                    "concept:" + digest(target)[:24],
                    "concept",
                    concept["title"],
                    concept["body"],
                )
                changes[target] = notes[target]
                created_concepts[target] = concept
            text = notes[source]
            if not relationship_present(
                text, target, payload["relationship"], source, notes, allow_untyped=False
            ):
                from .consolidations import append_link

                text = append_link(
                    text, target, payload["relationship"], payload["justification"], pid
                )
                notes[source] = text
                changes[source] = text
        elif kind == "removal":
            key, target = payload["item_key"], payload["note"]
            if key in state["membership"]:
                raise VaultError(
                    "Paper has returned to the collection; this removal decision is obsolete"
                )
            current_impact = impact(target, original_notes)
            previews.append(
                {"proposal": pid, "decision": review["decision"], "note": target, **current_impact}
            )
            if current_impact != payload["impact"]:
                raise VaultError("Removal impact changed; sync and review the new removal proposal")
            if target not in notes:
                raise VaultError("Removal target is missing")
            head, _ = frontmatter(notes[target])
            if (
                head.get("id") != f"zotero:{key}"
                or head.get("generated") is not True
                or head.get("kind") != "literature"
            ):
                raise VaultError("Removal target is not the registered generated literature note")
            replace_section(
                notes[target], "managed", ""
            )  # Validate ownership markers before any action.
            replace_section(notes[target], "links", "")
            decision = review["decision"]
            if decision == "delete":
                destructive = True
                changes[target] = None
                del notes[target]
                for name, text in list(notes.items()):
                    matches = [
                        ref
                        for ref in references(text, name, original_notes)
                        if ref.target == target
                    ]
                    if not matches:
                        continue
                    # Only the Python-owned links region is automatically cleaned.
                    try:
                        owned = frontmatter(text)[0].get("generated") is True
                    except VaultError:
                        owned = False
                    if (
                        owned
                        and not name.startswith("My Notes/")
                        and "<!-- links:start -->" in text
                    ):
                        replace_section(text, "links", "")
                        start = text.index("<!-- links:start -->")
                        end = text.index("<!-- links:end -->")
                        removable = [m for m in matches if start <= m.start < end]
                        for match in reversed(removable):
                            text = text[: match.start] + target[:-3] + text[match.end :]
                        if removable:
                            notes[name] = text
                            changes[name] = text
                    remaining = [
                        ref
                        for ref in references(text, name, original_notes)
                        if ref.target == target
                    ]
                    if remaining:
                        proposal(
                            "revision",
                            {
                                "note": name,
                                "reason": f"Source removed: {key}",
                                "suggestion": f"Review the relationship and unsupported claims associated with {target}; remove or reattribute links manually.",
                                "evidence": [],
                            },
                            registry,
                            notes,
                            changes,
                        )
                state["papers"][key]["disposition"] = "deleted"
            elif decision == "flag":
                # Kept separate from user-editable frontmatter.
                text = notes[target]
                section = text.split("<!-- managed:start -->")[1].split("<!-- managed:end -->")[0]
                text = replace_section(
                    text,
                    "managed",
                    REMOVAL_FLAG + section.strip(),
                )
                notes[target] = text
                changes[target] = text
                state["papers"][key]["disposition"] = "flagged"
            else:
                state["papers"][key]["disposition"] = "kept"
        # Advisory revisions are acknowledged, never automatically pasted into sources.
        record["applied"] = True
        record["applied_at"] = now()
    return changes, previews, destructive
