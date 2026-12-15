"""One-shot orchestration. Source snapshots and generated files commit together."""

from __future__ import annotations

import difflib
import importlib.util
import json
import subprocess
from collections import Counter
from copy import deepcopy
from pathlib import Path

from .agents import (
    AuthenticationError,
    fits,
    payload_budget,
    validate_note_evidence,
)
from .cancellation import check_cancelled
from .chunking import outline
from .config import ROLES, Config
from .dashboard import OPERATIONS
from .dashboard import render as render_dashboard
from .identities import literature_path
from .inference_errors import (
    AllowanceExhausted,
    InferenceTimeout,
    InvalidModel,
    OperationDeferred,
    RateLimited,
)
from .notes import (
    bibliography,
    diagnostics,
    impact,
    orphans,
    read_notes,
    set_analysis,
    summary_content,
    update_note,
)
from .operations import deferred_operations
from .paths import environment
from .processing import Processor, size, terms
from .recipes import content_recipe, document_recipe, reasoning_recipe, stage_recipe
from .registry import Registry
from .review_state import candidate_groups, concept_catalog, migrate_matching_dependencies
from .review_workflow import readiness, select_reviews
from .reviews import (
    REMOVAL_FLAG,
    apply_decisions,
    archive_finalized,
    checkpoint,
    claim_proposal,
    claim_sources_changed,
    counts,
    link_proposal,
    proposal,
    proposed_endpoints,
    read_reviews,
    refresh_pending,
    reviewable_revision,
    revise_proposals,
)
from .runtimes import LLMRunner
from .scientific import (
    SUMMARY_ONLY,
    graph_notes,
    graph_signature,
    scientific_notes,
    scientific_text,
    summary_only,
)
from .sources import (
    coverage_error,
    inspect_pdf,
    manuscript,
    ocr_diagnostics,
    page_coverage,
    usable_pages,
)
from .starter import home_template
from .storage import (
    VaultError,
    atomic,
    commit,
    digest,
    file_hash,
    frontmatter,
    inside,
    markdown,
    now,
    read_json,
    replace_section,
)
from .zotero import Zotero

STATE = ".pipeline/state.json"
# The agents each operation runs over the notes in the vault after summarizing.
STAGE_ROLES = {
    "all": ("linking", "synthesis", "maintenance"),
    "summaries": (),
    "links": ("linking",),
    "tidy": ("synthesis", "maintenance"),
}
RESOLVED_ORPHAN = (
    "\n\n## Resolution\n\nThe note is linked, has proposed relationships, or no longer "
    "exists. Sync closed this advisory without changing any note.\n"
)


class IntegrationError(VaultError):
    """A failed transaction or concurrent edit requires stopping the run."""


def initial_state() -> dict:
    return {
        "schema": 1,
        "identity": None,
        "server": None,
        "membership": [],
        "papers": {},
        "works": {},
        "personal": {},
        "proposals": {},
        "graph_digest": None,
        "last_success": None,
        "warnings": [],
    }


def record_runs(state: dict, stage: str, run: dict) -> None:
    """When each operation last ran; a full run counts for all three."""
    stages = ("summaries", "links", "tidy") if stage == "all" else (stage,)
    state.setdefault("last_runs", {}).update(dict.fromkeys(stages, run))


class Pipeline:
    def __init__(self, config: Config, zotero=None, agent=None, progress=None):
        self.config, self.root = config, config.root
        self.on_progress = progress
        self.zotero = zotero if zotero is not None else Zotero(config)
        self.agent = agent if agent is not None else LLMRunner(config)

    def state(self) -> dict:
        state = read_json(inside(self.root, STATE), initial_state())
        if not isinstance(state, dict) or state.get("schema") not in (1, 2):
            raise VaultError(
                "Unsupported state schema; restore matching code or migrate explicitly"
            )
        required = initial_state()
        if not all(k in state for k in required) or not all(
            isinstance(state[k], type(required[k]))
            for k in ("membership", "papers", "works", "personal", "proposals", "warnings")
        ):
            raise VaultError("State structure is damaged; restore .pipeline/state.json from backup")
        if state["identity"] not in (None, self.config.identity):
            raise VaultError(
                "Zotero library/collection settings changed. Use a fresh vault for a different collection; --full preserves identity."
            )
        return state

    def recipe(self, role=None) -> str:
        if role:
            return stage_recipe(self.config, role)
        return digest(
            [
                stage_recipe(self.config, r)
                for r in (
                    "literature",
                    "manuscript",
                    "concepts",
                    "linking",
                    "synthesis",
                    "maintenance",
                    "retrieval",
                )
            ]
        )

    def retry_limit(self, record):
        role = record.get("processing_role") or (
            "manuscript" if str(record.get("note", "")).startswith("My Work/") else "literature"
        )
        return (
            self.config.runtime(role)[1]
            .get("retry_policy", {})
            .get("max_attempts", self.config.processing("max_retry_attempts"))
        )

    def graph_retry_limit(self):
        return max(
            self.config.runtime(role)[1]
            .get("retry_policy", {})
            .get("max_attempts", self.config.processing("max_retry_attempts"))
            for role in ("concepts", "linking", "synthesis", "maintenance")
        )

    def graph_profile(self):
        """Run-time agent configuration; another model may succeed where one failed."""
        return digest(
            [
                stage_recipe(self.config, role)
                for role in ("concepts", "linking", "synthesis", "maintenance")
            ]
        )

    def graph_focus(self, state, notes, recipe, retry=False):
        """Notes whose conceptual reasoning is unfinished under the current recipe.

        Progress is recorded per note, so an interrupted run resumes only the notes it
        did not finish. Notes that failed repeatedly with unchanged scientific text are
        excluded until they change, the agent configuration changes, or a retry is asked.
        Returns (focus, exhausted, fingerprints).
        """
        fingerprints = {n: digest(scientific_text(t)) for n, t in graph_notes(notes).items()}
        done = (state.get("graph_notes") or {}) if state.get("graph_recipe") == recipe else {}
        pending = {n for n, fingerprint in fingerprints.items() if done.get(n) != fingerprint}
        exhausted = set()
        if not retry and state.get("graph_agent_recipe") == self.graph_profile():
            limit = self.graph_retry_limit()
            for name in pending:
                failure = (state.get("graph_failures") or {}).get(name) or {}
                if (
                    failure.get("fingerprint") == fingerprints[name]
                    and failure.get("attempts", 0) >= limit
                ):
                    exhausted.add(name)
        return pending - exhausted, exhausted, fingerprints

    def synchronization_status(self, state, reviews, notes=None):
        previous = (state.get("last_report") or {}).get("status")
        if previous == "failed":
            return "failed"
        if state.get("graph_digest") is None and not state.get("last_attempt"):
            return "incomplete_resumable"
        records = [*state["papers"].values(), *state["works"].values()]
        if state.get("graph_error"):
            return "incomplete_resumable" if state.get("graph_retryable", True) else "failed"
        if any(
            r.get("status") in {"pending", "running", "deferred"}
            or (r.get("retryable") and r.get("attempts", 0) < self.retry_limit(r))
            for r in records
        ):
            return "incomplete_resumable"
        if any(r.get("status") == "failed" for r in records):
            return "failed"
        if notes is not None and graph_signature(notes, reasoning_recipe(self.config)) != state.get(
            "graph_digest"
        ):
            # Summaries are done; Find Concepts and Links has notes to work on.
            return "links_pending"
        if any(
            r.get("error") or r.get("completeness") in {"metadata_only", "partial"} for r in records
        ):
            return "completed_with_limitations"
        active = any(
            not r.get("applied")
            and not r.get("superseded_by")
            and not r.get("resolution")
            and reviews[p]["status"] in {"pending", "approved"}
            for p, r in state["proposals"].items()
        )
        return "completed_reviews_pending" if active else "up_to_date"

    def dashboard(
        self,
        state: dict,
        reviews: dict,
        error: str | None = None,
        notes: dict | None = None,
        links_pending: bool | None = None,
    ) -> str:
        path = inside(self.root, "Home.md")
        # Home.md is per-vault and untracked; a vault without one starts from the
        # starter copy, and the next commit writes it with the current dashboard.
        text = path.read_text(encoding="utf-8") if path.exists() else home_template(self.root)
        report = state.get("last_report") or {}
        if links_pending is None:
            # Hashing every note on each checkpoint is too slow for large vaults: without
            # the notes, the last run's answer stands.
            links_pending = (
                bool(graph_notes(notes))
                and graph_signature(notes, reasoning_recipe(self.config))
                != state.get("graph_digest")
                if notes is not None
                else bool(report.get("links_pending"))
            )
        progress = getattr(self, "last_progress", None) or {}
        running = None
        if progress and progress.get("stage") not in {"complete", "incomplete", "failed"}:
            operation = OPERATIONS.get(getattr(self, "current_stage", "all"), "Full run")
            running = f"{operation}: {progress['stage']}"
        if running:
            status = "running"
        elif not report and not state["papers"] and not state["works"]:
            status = "not_started"
        elif error:
            status = "failed"
        else:
            status = self.synchronization_status(state, reviews)
            if links_pending and status in {
                "up_to_date",
                "completed_reviews_pending",
                "completed_with_limitations",
            }:
                status = "links_pending"
        approved = sum(
            reviews.get(pid, {}).get("status") == "approved"
            and not r.get("applied")
            and not r.get("superseded_by")
            and not r.get("resolution")
            for pid, r in state["proposals"].items()
        )
        body = render_dashboard(
            state,
            status=status,
            pending=counts(reviews, state["proposals"]),
            approved=approved,
            links_pending=links_pending,
            running=running,
            error=bool(error),
        )
        return replace_section(text, "dashboard", body)

    def merged_reviews(self, state: dict, changes: dict) -> dict:
        result = {}
        for pid, record in state["proposals"].items():
            text = changes.get(record["path"])
            if text is None:
                text = inside(self.root, record["path"]).read_text(encoding="utf-8")
            result[pid] = frontmatter(text)[0]
        return result

    def progress(self, stage: str, **details) -> None:
        check_cancelled()
        self.last_progress = {"stage": stage, **details}
        if self.on_progress:
            self.on_progress(self.last_progress)

    def baseline(self, state):
        self._baseline_notes = read_notes(self.root)
        self._baseline_files = {
            n: inside(self.root, n).read_bytes()
            for n in [
                "Home.md",
                STATE,
                "config.yaml",
                "works.yaml",
                "AGENTS.md",
                *[f"agents/{r}.md" for r in ROLES],
                *[r["path"] for r in state["proposals"].values()],
            ]
            if inside(self.root, n).exists()
        }

    def save(self, state, changes=None, links_pending=None):
        changes = dict(changes or {})
        try:
            archived = archive_finalized(self.root, state["proposals"], changes)
            self.archived_reviews = getattr(self, "archived_reviews", 0) + len(archived)
            if state.get("concept_registry") is not None or state["proposals"]:
                registry = Registry(state.get("concept_registry"))
                current_notes = dict(self._baseline_notes)
                for name, value in changes.items():
                    if name.startswith(("Literature/", "Concepts/", "My Notes/", "My Work/")):
                        if value is None:
                            current_notes.pop(name, None)
                        else:
                            current_notes[name] = value
                registry.reviewed(state["proposals"], current_notes)
                state["concept_registry"] = registry.data
            changes["Home.md"] = self.dashboard(
                state, self.merged_reviews(state, changes), links_pending=links_pending
            )
            changes[STATE] = json.dumps(state, ensure_ascii=False, indent=2)
            self._commit_checked(changes)
        except (OSError, VaultError) as exc:
            raise IntegrationError(str(exc)) from exc
        # Advance expected bytes, never absorb a concurrent user edit into our baseline.
        for name, text in changes.items():
            if name.startswith(("Literature/", "My Work/", "My Notes/", "Concepts/")):
                if text is None:
                    self._baseline_notes.pop(name, None)
                else:
                    self._baseline_notes[name] = text
            else:
                if text is None:
                    self._baseline_files.pop(name, None)
                else:
                    self._baseline_files[name] = text.encode("utf-8")

    def sync(
        self,
        full: bool = False,
        dry_run: bool = False,
        startup: bool = False,
        retry: bool = False,
        stage: str = "all",
        resummarize=(),
    ) -> dict:
        """Run one operation, or all of them in order (stage "all").

        summaries: read the collection and works; summarize only what has no summary yet
        (or what resummarize names). links: concept extraction and linking over the notes
        in the vault; tidy: synthesis and maintenance revisions. links and tidy never
        contact Zotero and never summarize.
        """
        if stage not in STAGE_ROLES:
            raise VaultError(f"Unknown stage {stage}")
        if resummarize and stage not in {"all", "summaries"}:
            raise VaultError("Only summarizing can re-summarize documents")
        self._interruption_reported = False
        try:
            return self._sync(full, dry_run, startup, retry, stage, set(resummarize))
        except KeyboardInterrupt:
            if not dry_run:
                self.report_error("Synchronization interrupted; completed work remains resumable")
                self._interruption_reported = True
            raise

    def tidy(self, retry: bool = False, dry_run: bool = False) -> dict:
        """Revision suggestions for every note, then one comparison per overlapping concepts.

        A group of similar concepts is compared once: a decided or rejected comparison is
        not asked again by later runs; Concepts in the reviews pane can still ask.
        """
        result = self.sync(retry=retry, dry_run=dry_run, stage="tidy")
        if dry_run:
            return result
        state = self.state()
        notes = read_notes(self.root)
        reviews = read_reviews(self.root, state["proposals"])
        asked = state.get("suggested_concept_groups") or {}
        groups = [
            g
            for g in candidate_groups(
                notes, state["proposals"], reviews, state.get("concept_distinctions")
            )
            if len(g["members"]) >= 2 and not g.get("settled_by") and g["id"] not in asked
        ]
        suggestions, errors = [], []
        for number, group in enumerate(groups, 1):
            self.progress("concept overlaps", processed=number - 1, remaining=len(groups))
            try:
                suggestions.append(self.suggest_consolidation(group["id"]))
            except (AllowanceExhausted, OperationDeferred, RateLimited) as exc:
                errors.append(f"Concept comparison stopped: {exc}")
                break
            except VaultError as exc:
                errors.append(f"Concept comparison {group['id']} failed: {exc}")
        result.update(
            concept_overlaps=len(groups),
            consolidation_suggestions=suggestions,
            consolidation_errors=errors,
            warnings=[*result.get("warnings", []), *errors],
        )
        return result

    def _sync(
        self, full=False, dry_run=False, startup=False, retry=False, stage="all", resummarize=()
    ):
        documents = stage in {"all", "summaries"}
        roles = STAGE_ROLES[stage]
        self.archived_reviews = 0
        self.current_processor = None
        self.current_plan = {}
        self.current_stage = stage
        state = deepcopy(self.state())
        if full and startup:
            raise VaultError("--startup is incremental; use --full separately")
        self.baseline(state)
        reviews = read_reviews(self.root, state["proposals"])
        if documents:
            if getattr(self.zotero, "server", None) is None:
                self.zotero.server = state.get("server")
            self.progress("snapshot")
            # Incomplete/API/auth failures never advance membership.
            snapshot = self.zotero.snapshot()
            # Skipped parents count as outside the collection: never processed, removal reviewed.
            snapshot = {k: item for k, item in snapshot.items() if not self.config.skipped(k)}
            if state.get("server") and self.zotero.server and state["server"] != self.zotero.server:
                raise VaultError("Zotero instance differs from stored state; use a new vault")
        else:
            # Reasoning works on the notes in the vault: the collection as last summarized.
            snapshot = {
                k: {
                    "metadata": state["papers"].get(k, {}).get("metadata") or {"key": k, "data": {}}
                }
                for k in state["membership"]
            }
        # Summary-only parents get one quick overview and stay outside the concept graph.
        paper_roles = {
            key: "overview" if self.config.summary_only(key, item) else "literature"
            for key, item in snapshot.items()
        }
        self._paper_roles = paper_roles
        paper_recipes = {
            role: content_recipe(self.config, role) for role in ("literature", "overview")
        }

        def paper_recipe(key):
            # OCR settings matter only to papers whose recorded pages needed OCR.
            pages = [
                page
                for entry in state["papers"].get(key, {}).get("attachment_processing", {}).values()
                if isinstance(entry, dict)
                for page in entry.get("page_processing") or []
            ]
            return document_recipe(self.config, paper_recipes[paper_roles[key]], pages)

        notes = deepcopy(self._baseline_notes)
        self._run_initial_notes = dict(notes)
        self._run_initial_proposals = set(state["proposals"])
        self._run_initial_duplicates = sum(
            r.get("suppressed_duplicates", 0) for r in state["proposals"].values()
        )
        recipe = reasoning_recipe(self.config)
        summary_recipe = content_recipe(self.config, "literature")
        manuscript_recipe = content_recipe(self.config, "manuscript")
        if state.get("recipe_policy") != 2:
            for r in state["papers"].values():
                if r.get("status", "successful") == "successful" and r.get(
                    "summary_recipe"
                ) == stage_recipe(self.config, "literature", legacy=True):
                    r["summary_recipe"] = summary_recipe
            for r in state["works"].values():
                if r.get("status", "successful") == "successful" and r.get(
                    "recipe"
                ) == stage_recipe(self.config, "manuscript", legacy=True):
                    r["recipe"] = manuscript_recipe
            for name, r in state.get("concept_registry", {}).get("documents", {}).items():
                if (
                    name in notes
                    and r.get("fingerprint") == digest(scientific_text(notes[name]))
                    and r.get("recipe") == stage_recipe(self.config, "concepts", legacy=True)
                ):
                    r["recipe"] = content_recipe(self.config, "concepts")
            legacy_graph_recipe = digest(
                [
                    stage_recipe(self.config, role, legacy=True)
                    for role in ("concepts", "linking", "synthesis", "maintenance", "retrieval")
                ]
            )
            if state.get("graph_recipe") == legacy_graph_recipe and not state.get("graph_error"):
                if state.get("graph_notes") == {
                    n: digest(scientific_text(t)) for n, t in notes.items()
                }:
                    state["graph_digest"] = graph_signature(notes, recipe)
                state["graph_recipe"] = recipe
            state["recipe_policy"] = 2
        if state.get("concept_link_policy") != 1:
            # Concepts created by approved links used to be recorded as reasoned at
            # creation, so linking never took them as its focus. Queue each concept
            # the ledger shows was never a linking focus for that pass alone.
            linked = {
                r.get("focus")
                for r in (state.get("reasoning_operations") or {}).values()
                if r.get("role") == "linking"
            }
            reasoned = state.get("graph_notes") or {}
            for name, text in notes.items():
                fingerprint = digest(scientific_text(text))
                if (
                    name.startswith("Concepts/")
                    and name not in linked
                    and reasoned.get(name) == fingerprint
                ):
                    del reasoned[name]
                    state.setdefault("link_focus", {})[name] = fingerprint
                    state["graph_digest"] = None  # The graph stage has work again.
            state["concept_link_policy"] = 1
        processor = Processor(
            self.config,
            self.agent,
            recipe,
            self.progress,
            full,
            dry_run=dry_run,
            retry=retry,
            operation_budget=self.config.processing("startup_max_operations") if startup else None,
        )
        self.current_processor = processor
        identified = {}
        for name, text in sorted(notes.items()):
            if not name.startswith("Literature/") or not text.startswith("---\n"):
                continue
            meta, _ = frontmatter(text)
            identity = meta.get("id")
            if isinstance(identity, str) and identity.startswith("zotero:"):
                key = identity.removeprefix("zotero:")
                if key in identified:
                    raise VaultError(f"Multiple literature notes share Zotero identity {key}")
                identified[key] = name
        for key, name in identified.items():
            registered_path = state["papers"].get(key, {}).get("note")
            if registered_path and registered_path != name:
                raise VaultError(
                    f"Literature note moved outside migration: {key}; restore its registered path {registered_path} before migrating"
                )
        paths = {
            key: state["papers"].get(key, {}).get("note")
            or identified.get(key)
            or literature_path(key, item["metadata"], self.root)
            for key, item in snapshot.items()
        }
        selection_reasons = {}

        def annotation_content(value):
            if isinstance(value, dict):
                return {
                    k: annotation_content(v)
                    for k, v in sorted(value.items())
                    if k not in {"version", "dateAdded", "dateModified", "lastModified"}
                }
            if isinstance(value, list):
                return [annotation_content(v) for v in value]
            return value

        def source_signature(item):
            return digest(
                [
                    sorted(
                        (a["key"], a.get("sha256"), a["classification"], a.get("error"))
                        for a in item["attachments"]
                    ),
                    sorted(annotation_content(item.get("annotations", [])), key=digest),
                ]
            )

        def select_paper(key, item):
            old = state["papers"].get(key, {})
            role = paper_roles[key]
            recipe = paper_recipe(key)
            attempt = digest([source_signature(item), recipe, stage_recipe(self.config, role)])
            previous_source = old.get("source_signature")
            changed = (
                previous_source != source_signature(item)
                if previous_source
                else old.get("fingerprint") != digest([item["fingerprint"], recipe])
            )
            # A summary in its note is the user's: it is redone only on request, for a new
            # processing mode, or to finish an unfinished attempt; never because the source
            # or the agent settings changed. A changed source is reported instead. A summary
            # with incomplete coverage is unfinished: a source or recipe change (a missing
            # supplement arriving, OCR enabled) drafts its completion for review.
            established = (
                bool(old.get("processed"))
                and paths[key] in notes
                and old.get("completeness", "complete") in {"complete", "summary_only"}
            )
            if key in state["papers"]:
                if established and changed:
                    old["source_changed"] = True
                else:
                    old.pop("source_changed", None)
            reason = (
                "re-summarize requested"
                if key in resummarize
                else "explicit full sync"
                if full
                else "explicit retry"
                if retry
                and (
                    old.get("status", "successful") != "successful"
                    or old.get("completeness", "complete") not in {"complete", "summary_only"}
                )
                else "processing mode changed"
                if established and old.get("processing_role", "literature") != role
                else "new collection member"
                if key not in state["membership"] and not established
                else "source or summary recipe changed"
                if not established
                and (changed or old.get("summary_recipe", summary_recipe) != recipe)
                else "unfinished operation"
                if old.get("status") in {"pending", "running", "deferred"}
                else "temporary failure retry"
                if old.get("retryable")
                and old.get("attempts", 0)
                < self.config.runtime(role)[1]
                .get("retry_policy", {})
                .get("max_attempts", self.config.processing("max_retry_attempts"))
                else "unfinished agent configuration changed"
                if old.get("status") == "failed"
                and old.get("agent_recipe") != stage_recipe(self.config, role)
                else "missing generated note"
                if paths[key] not in notes and not old.get("claim_review") and old.get("processed")
                else None
            )
            if reason:
                selection_reasons[key] = reason
            return reason, attempt

        selections = (
            {k: select_paper(k, v) for k, v in sorted(snapshot.items())} if documents else {}
        )
        changed_papers = [
            key for key in sorted(snapshot) if key in selections and selections[key][0]
        ]
        removed = sorted(set(state["membership"]) - set(snapshot)) if documents else []
        unknown = sorted(
            k
            for k in resummarize - set(snapshot)
            if k not in {w["id"] for w in self.config.works()}
        )
        if unknown:
            raise VaultError(f"Nothing to re-summarize for {', '.join(unknown)}")
        restored = {}
        for key in sorted(snapshot) if documents else ():
            # A summary that returns to the collection is current again; a removal flag
            # Python added to it goes, since the summary itself is no longer rewritten.
            record = state["papers"].get(key, {})
            if record.get("disposition") not in {"absent", "flagged"}:
                continue
            path = paths[key]
            if record["disposition"] == "flagged" and REMOVAL_FLAG in notes.get(path, ""):
                notes[path] = notes[path].replace(REMOVAL_FLAG, "", 1)
                restored[path] = notes[path]
            record["disposition"] = "active"
        works, changed_works, warnings, skipped, partial_candidates = {}, [], [], {}, {}
        page_diagnostics = {}
        for key, item in snapshot.items() if documents else ():
            attachments = item["attachments"]
            for attachment in attachments:
                if attachment["classification"] == "ignore":
                    warnings.append(
                        f"Ignored attachment {attachment['key']} on {key}: {attachment.get('reason', 'configured ignore or unsupported format')}"
                    )
            errors = [a["error"] for a in attachments if a.get("error")]
            readable = [
                a for a in attachments if a["classification"] != "ignore" and not a.get("error")
            ]
            if not any(a["classification"] != "ignore" for a in attachments):
                errors.append("no processable PDF; no readable main/supplementary PDF")
            if errors and readable:
                partial_candidates[key] = "; ".join(errors)
                warnings.append(
                    f"Paper {key}: available attachments will be processed with partial coverage: {partial_candidates[key]}"
                )
            if errors and not readable:
                skipped[key] = "; ".join(errors)
                warnings.append(f"Paper {key} skipped: {skipped[key]}")
        # Invalid registry/authorization is fatal.
        registered = self.config.works() if documents else []
        work_errors = {}
        for work in registered:
            key = work["id"]
            old = state["works"].get(key, {})
            # A replacement source will be read and its own includes checked below.
            current_source = self.config.authorized(work["source_path"])
            if old.get("source") == str(current_source):
                for name in old.get("files", {}):
                    self.config.authorized(name)  # Revoked include access invalidates reuse.
            try:
                files = old.get("files", {})
                # Registration details (title, status) alone are not a new source.
                same_source = bool(
                    old.get("source") == str(current_source)
                    and files
                    and all(file_hash(self.config.authorized(p)) == h for p, h in files.items())
                )
                # As for papers: a summary in its note is redone only on request.
                established = (
                    old.get("status", "successful") == "successful" and f"My Work/{key}.md" in notes
                )
                if key in state["works"]:
                    if established and not same_source:
                        old["source_changed"] = True
                    else:
                        old.pop("source_changed", None)
                if (
                    established
                    and key not in resummarize
                    and not full
                    and not (retry and old.get("completeness", "complete") != "complete")
                ):
                    continue
                unchanged = (
                    not full
                    and key not in resummarize
                    and old.get("metadata") == work
                    and old.get("recipe")
                    == document_recipe(self.config, manuscript_recipe, old.get("page_processing"))
                    and not (
                        retry
                        and (
                            old.get("status", "successful") != "successful"
                            or old.get("completeness", "complete") != "complete"
                        )
                    )
                    and old.get("status", "successful") not in {"pending", "running", "deferred"}
                    and not (
                        old.get("status") == "failed"
                        and old.get("agent_recipe") != stage_recipe(self.config, "manuscript")
                    )
                    and not (
                        old.get("retryable")
                        and old.get("attempts", 0)
                        < self.config.runtime("manuscript")[1]
                        .get("retry_policy", {})
                        .get("max_attempts", self.config.processing("max_retry_attempts"))
                    )
                    and same_source
                    and (f"My Work/{key}.md" in notes or old.get("claim_review"))
                )
                if unchanged:
                    continue
                if startup and len([k for k in changed_papers if k not in skipped]) + len(
                    changed_works
                ) >= self.config.processing("startup_max_documents"):
                    changed_works.append(key)
                    continue
                works[key] = manuscript(
                    self.config,
                    work,
                    (lambda path, source, sha: inspect_pdf(path, source, self.config.ocr))
                    if dry_run
                    else processor.extract,
                )
                page_diagnostics[f"work:{key}"] = page_coverage(works[key]["pages"])
                issue = coverage_error(works[key]["pages"])
                if issue:
                    partial_candidates[f"work:{key}"] = issue
                    warnings.append(f"Manuscript {key}: {issue}")
            except (OSError, VaultError) as exc:
                work_errors[key] = str(exc)
                warnings.append(
                    f"Manuscript {key} unavailable/disappeared or invalid: {exc}; its summary was retained."
                )
                if (
                    not full
                    and not retry
                    and old.get("status") == "skipped"
                    and old.get("error") == str(exc)
                ):
                    continue
            changed_works.append(key)
            selection_reasons[f"work:{key}"] = (
                "source/recipe changed, explicit retry, or unfinished operation"
            )
        for key in list(state["works"]) if documents else ():
            if key in {w["id"] for w in registered}:
                continue
            record = state["works"][key]
            retained = record.get("status", "successful") == "successful" and notes.get(
                record.get("note", "")
            )
            if retained:
                warnings.append(f"Work {key} is no longer registered; its summary was retained.")
            else:
                # Never summarized (for example a failed attempt before the work was renamed):
                # nothing is retained, and an unregistered work is never retried, so its record
                # would otherwise keep every later sync incomplete.
                del state["works"][key]
                warnings.append(
                    f"Work {key} is no longer registered and was never summarized; "
                    "its unfinished record was dropped."
                )
        blockers = [
            f"{role}: input limit cannot fit instructions/schema/output reserve plus source context"
            for role in (
                "literature",
                "manuscript",
                "concepts",
                "linking",
                "synthesis",
                "maintenance",
            )
            if payload_budget(self.config, role) < 1500
        ]
        if blockers and not dry_run:
            raise VaultError("Invalid processing configuration: " + "; ".join(blockers))
        estimates = {}
        if dry_run and not blockers:
            for key in changed_papers:
                if key in skipped:
                    continue
                pages, attachment_errors = [], []
                for attachment in snapshot[key]["attachments"]:
                    if attachment["classification"] == "ignore" or attachment.get("error"):
                        continue
                    try:
                        extracted = inspect_pdf(
                            Path(attachment["path"]),
                            attachment["key"],
                            self.config.ocr,
                        )
                        page_diagnostics[attachment["key"]] = page_coverage(extracted)
                        pages.extend(usable_pages(extracted))
                        issue = coverage_error(extracted)
                        if issue:
                            attachment_errors.append(f"{attachment['key']}: {issue}")
                    except (VaultError, OSError) as exc:
                        attachment_errors.append(f"{attachment['key']}: {exc}")
                if not pages:
                    skipped[key] = "; ".join(attachment_errors) or "no processable PDF"
                    warnings.append(f"Paper {key} skipped: {skipped[key]}")
                    continue
                if attachment_errors:
                    partial_candidates[key] = "; ".join(attachment_errors)
                    warnings.append(f"Paper {key}: partial coverage: {partial_candidates[key]}")
                if paper_roles[key] == "overview":
                    estimates[key] = 1  # One bounded request over the opening pages.
                    continue
                try:
                    chunks = len(list(processor.batches("literature", {}, pages)))
                    estimates[key] = chunks + (1 if chunks > 1 else 0)
                except VaultError as exc:
                    blockers.append(f"Paper {key}: {exc}")
        personal = {
            n: digest(scientific_text(t)) for n, t in notes.items() if n.startswith("My Notes/")
        }
        graph_input = graph_signature(notes, recipe)
        graph_needed = bool(notes or changed_papers or changed_works) and (
            full or graph_input != state["graph_digest"] or bool(state.get("graph_error"))
        )
        # Tidying revisits every note; its finished jobs are skipped through the ledger.
        # Decided again after summarizing, which can add the first notes.
        reasoning = (stage == "tidy" and bool(notes)) or (bool(roles) and graph_needed)
        plan = {
            "stage": stage,
            "source_changed": sorted(
                [k for k, r in state["papers"].items() if r.get("source_changed")]
                + [f"work:{k}" for k, r in state["works"].items() if r.get("source_changed")]
            ),
            "providers": {
                role: self.config.runtime(role)[0]
                for role in (
                    "literature",
                    "overview",
                    "manuscript",
                    "concepts",
                    "linking",
                    "synthesis",
                    "maintenance",
                )
            },
            "papers": changed_papers,
            "works": changed_works,
            "removed": removed,
            "new": [k for k in snapshot if k not in state["papers"]],
            "modified": [k for k in changed_papers if k in state["papers"]],
            "unchanged": [k for k in snapshot if k not in changed_papers],
            "summary_only": sorted(k for k, role in paper_roles.items() if role == "overview"),
            "processable": [k for k in snapshot if k not in skipped],
            "skipped": skipped,
            "partial_candidates": partial_candidates,
            "page_processing": page_diagnostics,
            "ocr": ocr_diagnostics(self.config.ocr),
            "extraction_diagnostic_note": "Dry runs inspect native text only; OCR is not run during diagnostics. The configured OCR setting is unchanged and applies during synchronization.",
            "estimated_document_operations": len([k for k in changed_papers if k not in skipped])
            + len(works)
            if not dry_run
            else sum(estimates.values()) + len(works),
            "document_operation_estimates": estimates,
            "estimated_graph_operations": (
                3 * max(1, len(self.graph_focus(state, notes, recipe, retry=full or retry)[0]))
            )
            if graph_needed
            else 0,
            "operation_estimate_note": "Minimum summary calls; oversized documents require chunks/consolidation. Graph jobs use bounded retrieved fragments.",
            "personal_notes_changed": personal != state["personal"],
            "reasoning_needed": graph_needed,
            "warnings": warnings,
            "blocking_errors": blockers,
            "dry_run": dry_run,
            "selection_reasons": selection_reasons,
            "retried_operations": {
                key: reason
                for key, reason in selection_reasons.items()
                if "retry" in reason or "unfinished" in reason
            },
            "reasoning_operations": [],
            "startup": startup,
            "reasoning_deferred": bool(startup and graph_needed),
        }
        self.current_plan = plan
        if dry_run:
            return plan
        # Authenticate globally before accepting work requiring inference. Mock agents need no session.
        # Exhausted notes are not retried, so they alone do not require a provider session.
        graph_eligible = (
            full
            or retry
            or bool(changed_papers)
            or bool(works)
            or bool(self.graph_focus(state, notes, recipe)[0])
        )
        graph_auth = (
            not startup
            or state.get("graph_deferred")
            or any(
                r.get("role") in {"concepts", "linking", "synthesis", "maintenance"}
                and r["status"] != "completed"
                for r in processor.tasks.records.values()
            )
        ) and (
            (reasoning and (graph_eligible or stage == "tidy"))
            or any(k not in skipped for k in changed_papers)
            or bool(works)
        )
        if (
            any(k not in skipped for k in changed_papers)
            or works
            or (reasoning and (graph_eligible or stage == "tidy"))
        ) and hasattr(self.agent, "authenticate"):
            self.authenticate_agent(changed_papers, changed_works, graph_auth)
        for key in removed:
            if key in state["papers"]:
                old = state["papers"][key]
                old["removal_epoch"] = old.get("removal_epoch", 0) + 1
                old["disposition"] = "absent"
        for key in changed_papers:
            state["papers"].setdefault(
                key,
                {
                    "note": paths[key],
                    "processed": False,
                    "removal_epoch": 0,
                    "completeness": "metadata_only",
                },
            )
            record = state["papers"][key]
            attempt = selections[key][1]
            record.update(
                status="pending",
                disposition="active",
                attempts=record.get("attempts", 0) + 1
                if record.get("attempt_fingerprint") == attempt
                else 1,
                attempt_fingerprint=attempt,
                source_signature=source_signature(snapshot[key]),
                summary_recipe=paper_recipe(key),
                agent_recipe=stage_recipe(self.config, paper_roles[key]),
                processing_role=paper_roles[key],
                metadata=snapshot[key]["metadata"],
                fingerprint=digest([snapshot[key]["fingerprint"], paper_recipe(key)]),
            )
            if startup and key in skipped:
                record = state["papers"][key]
                record.update(status="skipped", completeness="metadata_only", error=skipped[key])
                record["attachment_processing"] = {
                    a["key"]: {
                        "completeness": "metadata_only",
                        "error": a.get("error"),
                        "classification": a["classification"],
                    }
                    for a in snapshot[key]["attachments"]
                }
        for work in registered:
            if work["id"] in changed_works:
                state["works"].setdefault(work["id"], {}).update(
                    status="pending",
                    processing_role="manuscript",
                    agent_recipe=stage_recipe(self.config, "manuscript"),
                )
        state.update(
            identity=self.config.identity,
            server=self.zotero.server if documents else state.get("server"),
            membership=sorted(snapshot),
            personal=personal,
            warnings=warnings,
            last_attempt=now(),
        )
        presentation = dict(restored)
        for key, item in sorted(snapshot.items()) if documents else ():
            state["papers"].setdefault(key, {})["metadata"] = item["metadata"]
            path = paths[key]
            if path in notes:
                meta, _ = frontmatter(notes[path])
                if (
                    meta.get("id") != f"zotero:{key}"
                    or meta.get("generated") is not True
                    or meta.get("kind") != "literature"
                ):
                    raise VaultError("Refusing to update bibliography with mismatched ownership")
                text = bibliography(
                    notes[path], key, item["metadata"], self.config.zotero.get("library", "users/0")
                )
                if text != notes[path]:
                    notes[path] = text
                    presentation[path] = text
        document_tasks = {}
        for category, keys, role in (
            ("papers", changed_papers, "literature"),
            ("works", changed_works, "manuscript"),
        ):
            for key in keys:
                if category == "papers":
                    role = paper_roles[key]
                record = state[category][key]
                task = digest(
                    [
                        "document",
                        category,
                        key,
                        record.get("source_signature") or record.get("fingerprint"),
                        content_recipe(self.config, role),
                    ]
                )
                document_tasks[(category, key)] = task
                processor.tasks.plan(
                    task,
                    kind="document",
                    role=role,
                    provider=self.config.runtime(role)[0],
                    document=key,
                )
        # Membership is complete independently of attachment processing; never infer removals from I/O.
        self.save(state, presentation)
        failed, partial = {}, {}
        scheduled_papers, scheduled_works = changed_papers, changed_works
        if startup:
            limit = self.config.processing("startup_max_documents")
            candidates = [k for k in changed_papers if k not in skipped]
            candidates.sort(
                key=lambda k: (
                    bool(state["papers"][k].get("processed")),
                    state["papers"][k].get("completeness") == "partial",
                    k,
                )
            )
            scheduled_papers = candidates[:limit]
            scheduled_works = changed_works[: max(0, limit - len(scheduled_papers))]
        for category, keys, scheduled in (
            ("papers", changed_papers, scheduled_papers),
            ("works", changed_works, scheduled_works),
        ):
            for key in set(keys) - set(scheduled):
                processor.tasks.update(
                    document_tasks[(category, key)],
                    "deferred",
                    reason="Startup document budget; resume during the next manual/startup Sync",
                )
        deferred = (
            len(changed_papers)
            + len(changed_works)
            - len(scheduled_papers)
            - len(scheduled_works)
            - (len([k for k in changed_papers if k in skipped]) if startup else 0)
        )
        total = len(scheduled_papers) + len(scheduled_works)
        completed = 0
        successful_documents = 0
        for key in scheduled_papers:
            self.progress(
                "documents",
                current=key,
                processed=completed,
                remaining=total - completed,
                skipped=len(skipped),
                failed=len(failed),
            )
            item, old = snapshot[key], state["papers"][key]
            task = document_tasks[("papers", key)]
            processor.tasks.update(task, "running")
            role = paper_roles[key]
            try:
                provider = self.config.runtime(role)[0]
                if provider in processor.blocked_providers:
                    raise OperationDeferred(processor.blocked_providers[provider])
                result, pages, attachment_errors, unavailable = (
                    self.overview_paper if role == "overview" else self.process_paper
                )(key, item, old, processor, state)
                if result is not None:
                    content = summary_content(
                        result,
                        pages,
                        {
                            "zotero": item["metadata"],
                            "attachments": item["attachments"],
                            "completeness": old["completeness"],
                        },
                    )
            except (AllowanceExhausted, OperationDeferred, RateLimited) as exc:
                old.update(status="deferred", error=str(exc), retryable=False)
                processor.tasks.update(
                    task, "deferred", reason=str(exc), error_type=getattr(exc, "code", "deferred")
                )
                self.save(state)
                completed += 1
                continue
            except (AuthenticationError, IntegrationError):
                raise
            except (OSError, VaultError) as exc:
                result = None
                old["completeness"] = "failed"
                attachment_errors, unavailable = {key: str(exc)}, {}
            if result is None:
                if old["completeness"] == "partial":
                    partial[key] = {**attachment_errors, **unavailable}
                error = (
                    "; ".join([*attachment_errors.values(), *unavailable.values()])
                    or "no processable PDF; no readable main/supplementary PDF"
                )
                if old["completeness"] == "failed":
                    failed[key] = error
                    old.update(status="failed", error=error, retryable=True)
                else:
                    skipped[key] = error
                    old.update(status="skipped", error=error, retryable=False)
                warnings.append(f"Paper {key}: {error}; existing note retained.")
                old["summary_recipe"] = paper_recipe(key)
                processor.tasks.update(
                    task, "failed" if old.get("retryable") else "completed", reason=error
                )
                self.save(state)
                completed += 1
                continue
            path = paths[key]
            changes = {}
            verification = processor.warnings_for(result)
            # Unverifiable quotes, the user's choice, or an existing summary it would replace.
            if verification or self.config.review_summaries or path in notes:
                context = {
                    "note": path,
                    "identity": f"zotero:{key}",
                    "kind": "literature",
                    "category": "papers",
                    "key": key,
                    "library": self.config.zotero.get("library", "users/0"),
                    "fingerprint": digest([item["fingerprint"], paper_recipe(key)]),
                    "analysis": SUMMARY_ONLY if role == "overview" else None,
                    "pages": pages,
                    "metadata": {
                        "zotero": item["metadata"],
                        "attachments": item["attachments"],
                        "completeness": old["completeness"],
                    },
                    "files": {
                        a["path"]: a["sha256"]
                        for a in item["attachments"]
                        if a.get("path")
                        and a.get("sha256")
                        and not a.get("error")
                        and a["classification"] != "ignore"
                    },
                }
                old["claim_review"] = claim_proposal(
                    result, verification, context, state["proposals"], notes, changes
                )
                old["claim_review_status"] = "pending"
                warnings.append(
                    f"Paper {key}: unverified draft retained for claim review; established note retained."
                    if verification
                    else f"Paper {key}: summary draft awaits your review; existing note unchanged."
                )
            else:
                notes[path] = update_note(
                    notes.get(path), f"zotero:{key}", "literature", result["title"], content
                )
                notes[path] = bibliography(
                    notes[path], key, item["metadata"], self.config.zotero.get("library", "users/0")
                )
                notes[path] = set_analysis(
                    notes[path], SUMMARY_ONLY if role == "overview" else None
                )
                changes[path] = notes[path]
                old.pop("claim_review", None)
                old.pop("claim_review_status", None)
            if old["completeness"] == "partial":
                partial[key] = {**attachment_errors, **unavailable}
                warnings.append(
                    f"Paper {key} partially processed; outstanding attachments: {', '.join(partial[key])}"
                )
            old.update(
                # Page coverage was just recorded: the recipe now reflects whether OCR matters.
                summary_recipe=paper_recipe(key),
                fingerprint=digest([item["fingerprint"], paper_recipe(key)]),
                note=path,
                processed=path in notes,
                status="successful",
                disposition="active",
                files=item["attachments"],
                error="; ".join(partial.get(key, {}).values()) or None,
                retryable=bool(attachment_errors),
            )
            old.pop("source_changed", None)
            if not verification and role == "overview":
                # Original passages serve graph retrieval, which skips summary-only notes.
                old.pop("passages", None)
            elif not verification:
                old["passages"] = self.store_passages(key, item["fingerprint"], pages)
            self.save(state, changes)
            processor.tasks.update(task, "completed")
            completed += 1
            successful_documents += 1
        for key in scheduled_works:
            self.progress(
                "manuscripts", current=key, processed=completed, remaining=total - completed
            )
            old = state["works"][key]
            task = document_tasks[("works", key)]
            processor.tasks.update(task, "running")
            if key in work_errors:
                old.update(status="skipped", completeness="metadata_only", error=work_errors[key])
                processor.tasks.update(
                    task, "completed", reason="Source unavailable; coverage limitation retained"
                )
                self.save(state)
                completed += 1
                continue
            source = works[key]
            issue = coverage_error(source["pages"])
            old["page_processing"] = page_coverage(source["pages"])
            if issue:
                partial[f"work:{key}"] = {"pages": issue}
            try:
                provider = self.config.runtime("manuscript")[0]
                if provider in processor.blocked_providers:
                    raise OperationDeferred(processor.blocked_providers[provider])
                result = processor.summarize("manuscript", source)
                if any(file_hash(Path(p)) != h for p, h in source["files"].items()):
                    raise VaultError("Manuscript changed while summarizing; retry sync")
                content = summary_content(result, source["pages"], source["metadata"])
            except (AllowanceExhausted, OperationDeferred, RateLimited) as exc:
                old.update(status="deferred", error=str(exc), retryable=False)
                processor.tasks.update(
                    task, "deferred", reason=str(exc), error_type=getattr(exc, "code", "deferred")
                )
                self.save(state)
                completed += 1
                continue
            except (AuthenticationError, IntegrationError):
                raise
            except (OSError, VaultError) as exc:
                failed[f"work:{key}"] = str(exc)
                old.update(
                    status="failed",
                    completeness="partial" if issue else "failed",
                    error=str(exc),
                    retryable=True,
                    attempts=old.get("attempts", 0) + 1,
                )
                warnings.append(f"Manuscript {key} failed: {exc}")
                processor.tasks.update(
                    task,
                    "failed",
                    reason=str(exc),
                    error_type=getattr(exc, "code", "source_failure"),
                )
                self.save(state)
                completed += 1
                continue
            path = f"My Work/{key}.md"
            if issue:
                warnings.append(f"Manuscript {key} partially processed: {issue}")
            changes = {}
            verification = processor.warnings_for(result)
            if verification or self.config.review_summaries or path in notes:
                context = {
                    "note": path,
                    "identity": f"work:{key}",
                    "kind": "manuscript",
                    "category": "works",
                    "key": key,
                    "fingerprint": source["fingerprint"],
                    "pages": source["pages"],
                    "metadata": source["metadata"],
                    "files": source["files"],
                }
                old["claim_review"] = claim_proposal(
                    result, verification, context, state["proposals"], notes, changes
                )
                old["claim_review_status"] = "pending"
                warnings.append(
                    f"Manuscript {key}: unverified draft retained for claim review."
                    if verification
                    else f"Manuscript {key}: summary draft awaits your review; existing note unchanged."
                )
            else:
                notes[path] = update_note(
                    notes.get(path), f"work:{key}", "manuscript", result["title"], content
                )
                changes[path] = notes[path]
                old.pop("claim_review", None)
                old.pop("claim_review_status", None)
            old.update(
                fingerprint=source["fingerprint"],
                files=source["files"],
                metadata=source["metadata"],
                recipe=document_recipe(self.config, manuscript_recipe, old["page_processing"]),
                completeness="partial" if issue else "complete",
                source=str(self.config.authorized(source["metadata"]["source_path"])),
                note=path,
                status="successful",
                error=issue,
                retryable=False,
            )
            old.pop("source_changed", None)
            if not verification:
                old["passages"] = self.store_passages(
                    f"work-{key}", source["fingerprint"], source["pages"]
                )
            self.save(state, changes)
            processor.tasks.update(task, "completed")
            completed += 1
            successful_documents += 1
        changes = {}
        revise_proposals(self.root, state["proposals"], reviews, notes, changes)
        for pid, record in state["proposals"].items():
            if record["kind"] == "claim" and record.get("superseded_by"):
                context = record["claim_context"]
                current = state[context["category"]][context["key"]]
                if current.get("claim_review") == pid:
                    current["claim_review"] = record["superseded_by"]
        for key, paper in state["papers"].items() if documents else ():
            path = paper["note"]
            if key not in snapshot and paper.get("disposition") == "absent" and path in notes:
                proposal(
                    "removal",
                    {
                        "item_key": key,
                        "note": path,
                        "reason": "Skipped in project setup"
                        if self.config.skipped(key)
                        else "Absent from a complete successful collection snapshot",
                        "epoch": paper["removal_epoch"],
                        "impact": impact(path, notes),
                    },
                    state["proposals"],
                    notes,
                    changes,
                )
        self.save(state, changes)
        graph_needed = (
            full
            or graph_signature(notes, recipe) != state["graph_digest"]
            or bool(state.get("graph_error"))
        )
        # Links bookkeeping (graph_notes, graph_digest, failures) belongs to linking;
        # tidying only revisits notes, and summarizing leaves both for their own runs.
        tidy = stage == "tidy"
        reasoning = bool(notes) and (tidy or (bool(roles) and graph_needed))
        graph_state = {
            k: deepcopy(state.get(k))
            for k in ("graph_failures", "graph_agent_recipe", "graph_error", "graph_deferred")
        }
        graph_profile = self.graph_profile()
        if retry or full or state.get("graph_agent_recipe") != graph_profile:
            # An explicit retry or another agent configuration may succeed where one failed.
            state["graph_failures"] = {}
        state["graph_agent_recipe"] = graph_profile
        # Superseded by per-note progress (graph_notes) and per-note failure counts.
        state.pop("graph_retry_attempts", None)
        state.pop("graph_attempt_signature", None)
        previous_graph_error = state.get("graph_error")
        graph_error = None
        graph_retryable = True
        resume_graph = state.get("graph_deferred", False) or any(
            r.get("role") in {"concepts", "linking", "synthesis", "maintenance"}
            and r["status"] in {"pending", "running", "failed", "deferred"}
            for r in processor.tasks.records.values()
        )
        graph_deferred = bool(roles and startup and graph_needed and not resume_graph)
        if reasoning and (not startup or resume_graph):
            recipe_changed = state.get("graph_recipe") != recipe
            if (full or recipe_changed) and not tidy:
                # Record the recipe before any job runs, so notes completed by this run
                # stay completed even if the run stops early.
                state["graph_notes"] = {}
                state["graph_recipe"] = recipe
            state["graph_notes"] = {
                n: h for n, h in (state.get("graph_notes") or {}).items() if n in notes
            }
            failures = state.setdefault("graph_failures", {})
            for name in set(failures) - notes.keys():
                del failures[name]
            changed, exhausted, fingerprints = self.graph_focus(state, notes, recipe)
            if tidy:
                changed, exhausted = set(fingerprints), set()
            attempted_before = set(failures)
            passages = {}
            for record in [*state["papers"].values(), *state["works"].values()]:
                if record.get("passages") and record.get("note") in notes:
                    passages[record["note"]] = read_json(inside(self.root, record["passages"]), [])
            statuses = {
                r["note"]: {
                    "completeness": r.get("completeness", "complete"),
                }
                for r in [*state["papers"].values(), *state["works"].values()]
                if r.get("note")
            }
            concept_registry = Registry(state.get("concept_registry"))
            state["concept_registry"] = concept_registry.data
            phase_error = transport_error = None
            note_failures, unfinished = {}, set()
            try:
                # Includes notes that became summary-only: they leave concept retrieval.
                for name in set(concept_registry.data["documents"]) - graph_notes(notes).keys():
                    concept_registry.remove(name)
                indexed = 0
                # Tidying retrieves context from the index as linking left it.
                for name, text in sorted(scientific_notes(notes).items()) if not tidy else ():
                    self.progress(
                        "concepts",
                        current=name,
                        reason="Scientific content or concept recipe changed; completed indexing is reused",
                    )
                    provenance = {
                        "note_fingerprint": digest(text),
                        "source_fingerprint": next(
                            (
                                r.get("source_signature") or r.get("fingerprint")
                                for r in [*state["papers"].values(), *state["works"].values()]
                                if r.get("note") == name
                            ),
                            None,
                        ),
                    }
                    if concept_registry.update(self.config, name, text, provenance, processor):
                        indexed += 1
                        self.save(state)
                concept_registry.reviewed(state["proposals"], notes)
                current = scientific_notes(notes)
                ledger = state.setdefault("reasoning_operations", {})
                retrieval_recipes = [
                    content_recipe(self.config, "concepts"),
                    content_recipe(self.config, "retrieval"),
                ]
                for name in sorted(changed):
                    failure = None
                    try:
                        payloads = list(
                            concept_registry.batches(
                                self.config,
                                current,
                                {name},
                                sorted(snapshot),
                                passages,
                                statuses,
                            )
                        )
                    except VaultError as exc:
                        payloads, failure = [], str(exc)
                    occurrences = Counter()
                    for number, payload in enumerate(payloads, 1):
                        self.progress(
                            "reasoning",
                            batch=number,
                            focus_notes=len(changed),
                            reason="Changed scientific focus, stage recipe, or unfinished batch",
                        )
                        focus_text = payload["notes"][name]
                        occurrences[focus_text] += 1
                        context = {
                            k: v
                            for k, v in payload.items()
                            if k
                            not in {
                                "existing_relationships",
                                "document_status",
                                "active_literature",
                            }
                        }
                        link_only = (state.get("link_focus") or {}).get(name) == fingerprints[name]
                        for role in ("linking",) if link_only and "linking" in roles else roles:
                            # Keyed by the focus fragment, not by its retrieved neighbors:
                            # a finished fragment is not re-reasoned because another note changed.
                            operation = digest(
                                [
                                    content_recipe(self.config, role),
                                    *retrieval_recipes,
                                    role,
                                    name,
                                    focus_text,
                                    occurrences[focus_text],
                                ]
                            )
                            if not full and operation not in ledger:
                                # Receipts keyed by the earlier whole-payload contracts.
                                for previous in (
                                    digest([content_recipe(self.config, role), role, context]),
                                    digest(
                                        [
                                            stage_recipe(self.config, role, legacy=True),
                                            role,
                                            context,
                                        ]
                                    ),
                                ):
                                    if previous in ledger:
                                        ledger[operation] = dict(ledger[previous])
                                        break
                            if not full and operation in ledger:
                                processor.hits += 1
                                continue
                            selection = {
                                "role": role,
                                "focus": name,
                                "operation": operation,
                                "completed": False,
                                "reason": "explicit full sync"
                                if full
                                else "reasoning recipe changed"
                                if recipe_changed
                                else "unfinished reasoning batch"
                                if name in attempted_before or previous_graph_error
                                else "scientific focus changed",
                            }
                            plan["reasoning_operations"].append(selection)
                            if role == "linking" and link_only:
                                # A just-approved concept is related to notes that exist;
                                # it never starts new concepts, so approvals cannot cascade.
                                job = {**payload, "existing_targets_only": True}
                            elif role == "linking":
                                job = self.with_pending_concepts(
                                    payload, self.pending_concepts(state["proposals"], notes)
                                )
                            elif role == "maintenance":
                                # Registry annotations are private, per-fragment and repetitive
                                # by design; maintenance reviews notes the user can see.
                                job = {
                                    k: v for k, v in payload.items() if k != "concept_candidates"
                                }
                            else:
                                job = payload
                            task_id, _ = processor.plan_inference(role, job)
                            if startup and processor.calls >= self.config.processing(
                                "startup_max_operations"
                            ):
                                processor.tasks.update(
                                    task_id,
                                    "deferred",
                                    reason="Startup inference budget; resume next Sync",
                                )
                                processor.deferred_operations.append(task_id)
                                graph_deferred = True
                                unfinished.add(name)
                                continue

                            def admitted(result, job=job):
                                if not job.get("existing_targets_only"):
                                    return result
                                return {
                                    **result,
                                    "links": [x for x in result["links"] if x["target"] in notes],
                                }

                            try:
                                result = processor.run(
                                    role,
                                    job,
                                    lambda result: self.reasoning_changes(
                                        admitted(result), job, state, notes
                                    ),
                                )
                                registry, changes = self.reasoning_changes(
                                    admitted(result), job, state, notes
                                )
                            except (AuthenticationError, InvalidModel, IntegrationError):
                                raise
                            except (AllowanceExhausted, OperationDeferred, RateLimited) as exc:
                                # Not attributable to this note: retry without counting it.
                                transport_error = transport_error or str(exc)
                                unfinished.add(name)
                                self.save(state)
                                continue
                            except VaultError as exc:
                                # An invalid reply fails only this job. Its other output is
                                # not registered; the remaining jobs and notes continue.
                                failure = failure or str(exc)
                                continue
                            state["proposals"] = registry
                            selection["completed"] = True
                            ledger[operation] = {
                                "completed_at": now(),
                                "role": role,
                                "focus": name,
                            }
                            self.save(state, changes)
                    if failure and tidy:
                        warnings.append(f"Revision suggestions incomplete for {name}: {failure}")
                    elif tidy:
                        pass
                    elif failure:
                        previous = failures.get(name) or {}
                        failures[name] = {
                            "fingerprint": fingerprints[name],
                            "attempts": previous.get("attempts", 0) + 1
                            if previous.get("fingerprint") == fingerprints[name]
                            else 1,
                            "error": failure,
                            "failed_at": now(),
                        }
                        note_failures[name] = failure
                        warnings.append(f"Conceptual reasoning incomplete for {name}: {failure}")
                    elif name not in unfinished:
                        # Every job for this note finished: record it immediately.
                        state["graph_notes"][name] = fingerprints[name]
                        failures.pop(name, None)
                    self.save(state)
            except (AuthenticationError, IntegrationError):
                raise
            except (AllowanceExhausted, OperationDeferred, RateLimited) as exc:
                transport_error = transport_error or str(exc)
            except (VaultError, OSError) as exc:
                # A failed commit or conflict must never be treated as a recoverable inference failure.
                if (
                    read_notes(self.root) != self._baseline_notes
                    or inside(self.root, ".pipeline/transaction.json").exists()
                ):
                    raise
                phase_error = str(exc)
                warnings.append(f"Conceptual reasoning incomplete: {exc}")
            limit = self.graph_retry_limit()
            stopped = exhausted | {n for n in note_failures if failures[n]["attempts"] >= limit}
            remaining = (
                set(unfinished)
                if tidy
                else {
                    n for n in changed | exhausted if state["graph_notes"].get(n) != fingerprints[n]
                }
            )
            parts = [p for p in (phase_error, transport_error) if p]
            if note_failures:
                first = sorted(note_failures)[0]
                more = len(note_failures) - 1
                parts.append(
                    f"Conceptual reasoning failed for {first}: {note_failures[first]}"
                    + (f" (and {more} more note{'s' if more > 1 else ''})" if more else "")
                )
            if stopped:
                message = (
                    f"Conceptual reasoning stopped after {limit} failed attempts for "
                    f"{len(stopped)} note{'s' if len(stopped) > 1 else ''} "
                    f"({', '.join(sorted(stopped))}). Edit the note, change the agent "
                    "configuration, or use Retry Failed Work (sync --retry)."
                )
                parts.append(message)
                warnings.append(message)
            if remaining - stopped and not parts and not graph_deferred:
                parts.append(
                    f"Conceptual reasoning unfinished for {len(remaining - stopped)} note(s)"
                )
            graph_error = "; ".join(parts) or None
            graph_retryable = bool(remaining - stopped) or bool(phase_error)
            if not graph_error and not graph_deferred and not tidy:
                state.update(
                    graph_digest=graph_signature(notes, recipe),
                    graph_notes=dict(fingerprints),
                    graph_recipe=recipe,
                    graph_membership=sorted(snapshot),
                )
            changes = {}
            # An orphan is worth reporting only once linking has finished for the note
            # and never proposed a relationship touching it, at any status.
            reasoned = {
                n for n, h in (state.get("graph_notes") or {}).items() if fingerprints.get(n) == h
            }
            considered = reasoned - proposed_endpoints(state["proposals"])
            for revision in diagnostics(notes, considered):
                proposal("revision", revision, state["proposals"], notes, changes)
            self.resolve_orphan_reviews(state, reviews, orphans(notes) & considered, changes)
            if "link_focus" in state:
                # A queued note leaves the queue once linked, edited or removed.
                state["link_focus"] = {
                    n: h
                    for n, h in state["link_focus"].items()
                    if fingerprints.get(n) == h and state["graph_notes"].get(n) != h
                }
            self.save(state, changes)
        elif "linking" in roles and (not graph_needed or not notes):
            # Nothing is unfinished, so every note is reasoned under the current recipe.
            state.update(
                graph_digest=graph_signature(notes, recipe),
                graph_recipe=recipe,
                graph_notes={n: digest(scientific_text(t)) for n, t in notes.items()},
                link_focus={},
            )
        refresh_pending(
            self.root, {p: v for p, v in state["proposals"].items() if p in reviews}, notes, reviews
        )
        if "linking" in roles:
            state["graph_error"] = graph_error
            state["graph_deferred"] = bool(graph_deferred)
            state["graph_retryable"] = graph_retryable
        else:
            # Summarizing and tidying leave the links bookkeeping as linking left it.
            for k, v in graph_state.items():
                if v is None:
                    state.pop(k, None)
                else:
                    state[k] = v
        outstanding = {
            k: r.get("error")
            for group in (state["papers"], state["works"])
            for k, r in group.items()
            if r.get("error")
        }
        limitations = {
            k: r.get("completeness")
            for group in (state["papers"], state["works"])
            for k, r in group.items()
            if r.get("completeness") in {"partial", "metadata_only"}
        }
        complete = not (
            skipped
            or work_errors
            or failed
            or partial
            or graph_error
            or deferred
            or graph_deferred
            or outstanding
        )
        state["warnings"] = warnings
        resume = None
        if not complete:
            steps = []
            if AllowanceExhausted.code in processor.blocked_errors.values():
                steps.append("Wait for the provider allowance to reset.")
            if RateLimited.code in processor.blocked_errors.values():
                steps.append("Wait until the rate-limited request is eligible again.")
            if any(
                row.get("error_type") == InferenceTimeout.code and not row.get("evaluation_only")
                for row in processor.operations
            ):
                steps.append(
                    "Use Adjust timeout in the Research Vault sidebar, or lower Reasoning intensity "
                    "for the affected agent in Agent Settings."
                )
            if not steps:
                steps.append("Resolve the reported problem before retrying.")
            again = {
                "summaries": "Run Summarize again",
                "links": "Run Find Concepts and Links again",
                "tidy": "Run Tidy Vault again",
            }.get(stage, "Run Sync")
            steps.append(
                f"{again} to resume. If attempts are exhausted, use its retry option "
                "(--retry). Completed tasks are retained."
            )
            resume = " ".join(steps)
        if complete:
            state["last_success"] = now()
        self.save(state)
        plan.update(
            # Notes whose concepts and links are not current: work for Find Concepts and Links.
            links_pending=bool(notes)
            and graph_signature(notes, recipe) != state.get("graph_digest"),
            failed=failed,
            partial=partial,
            deferred_documents=deferred,
            reasoning_deferred=bool(graph_deferred),
            graph_error=graph_error,
            complete=complete,
            cache_hits=processor.hits,
            inference_operations=processor.calls,
            completed_operations=processor.completed_operations,
            completed_documents=successful_documents,
            inference_metadata=processor.operations,
            inference_failures=sum(
                r["validation_status"] == "failed" and not r.get("evaluation_only")
                for r in processor.operations
            ),
            evaluation_failures=processor.evaluation_failures,
            usage_by_agent=processor.usage_by_agent(),
            task_status=processor.tasks.summary(),
            deferred_operations=[
                r for r in processor.tasks.records.values() if r["status"] == "deferred"
            ],
            provider_interruptions=processor.blocked_providers,
            resume_instructions=resume,
            pending_claim_reviews=counts(self.merged_reviews(state, {}), state["proposals"])[
                "claim"
            ],
            pending_link_reviews=counts(self.merged_reviews(state, {}), state["proposals"])["link"],
            processing_failures=len(failed)
            + sum(len(e) for k, e in partial.items() if k not in failed)
            + int(bool(graph_error)),
        )
        final_reviews = self.merged_reviews(state, {})
        pending_total = sum(counts(final_reviews, state["proposals"]).values())
        approved_unapplied = sum(
            not r.get("applied")
            and not r.get("superseded_by")
            and not r.get("resolution")
            and final_reviews[p]["status"] == "approved"
            for p, r in state["proposals"].items()
        )
        retry_pending = any(
            r.get("status") in {"pending", "running", "deferred"}
            or (r.get("retryable") and r.get("attempts", 0) < self.retry_limit(r))
            for group in (state["papers"], state["works"])
            for r in group.values()
        )
        plan.update(
            status="incomplete_resumable"
            if (graph_error and graph_retryable) or retry_pending or deferred or graph_deferred
            else "failed"
            if graph_error
            or any(
                r.get("status") == "failed"
                for group in (state["papers"], state["works"])
                for r in group.values()
            )
            else "completed_with_limitations"
            if limitations or outstanding
            else "completed_reviews_pending"
            if pending_total or approved_unapplied
            else "up_to_date",
            scientific_notes_changed=sorted(
                n
                for n, t in notes.items()
                if state.get("graph_notes", {}).get(n) != digest(scientific_text(t))
            )
            if graph_error
            else sorted(
                n
                for n, t in notes.items()
                if digest(scientific_text(self._run_initial_notes.get(n, "")))
                != digest(scientific_text(t))
            ),
            new_proposals=len(set(state["proposals"]) - self._run_initial_proposals),
            suppressed_duplicates=sum(
                r.get("suppressed_duplicates", 0) for r in state["proposals"].values()
            )
            - self._run_initial_duplicates,
            archived_reviews=self.archived_reviews,
            outstanding_failures=outstanding,
            extraction_limitations=limitations,
            reasoning_needed=bool(graph_needed),
            technical_complete=not (
                graph_error
                or retry_pending
                or deferred
                or failed
                or graph_deferred
                or any(
                    r.get("status") == "failed"
                    for group in (state["papers"], state["works"])
                    for r in group.values()
                )
            ),
            source_coverage_complete=not limitations and not outstanding,
            human_reviews_pending=pending_total,
            approved_unapplied=approved_unapplied,
        )
        if processor.blocked_providers or processor.deferred_operations or graph_deferred:
            plan.update(status="incomplete_resumable", complete=False, technical_complete=False)
        if not processor.calls and not changed_papers and not changed_works:
            plan["message"] = (
                "Vault is up to date; no inference was required."
                if not outstanding
                else "No eligible changes; retained source limitations are documented. No inference was required."
            )
        self.progress(
            "complete" if complete else "incomplete",
            processed=completed,
            remaining=0,
            skipped=len(skipped) + len(work_errors),
            failed=len(failed),
            cache_hits=processor.hits,
        )
        state["last_report"] = {**plan, "completed_at": now()}
        record_runs(
            state, stage, {"at": state["last_report"]["completed_at"], "complete": complete}
        )
        self.save(state, links_pending=plan["links_pending"])
        self.log("sync", state["last_report"])
        return plan

    def authenticate_agent(self, papers, works, graph_needed):
        if isinstance(self.agent, LLMRunner):
            paper_roles = getattr(self, "_paper_roles", {})
            roles = sorted({paper_roles.get(k, "literature") for k in papers}) + (
                ["manuscript"] if works else []
            )
            if graph_needed:
                roles += ["concepts", "linking", "synthesis", "maintenance"]
            self.agent.authenticate(roles)
        else:
            self.agent.authenticate()

    def process_paper(self, key, item, old, processor, state):
        """Checkpoint each attachment independently, then consolidate only available evidence."""
        attachment_states = old.setdefault("attachment_processing", {})
        pages, summaries, labels, errors, unavailable = [], [], [], {}, {}
        for attachment in item["attachments"]:
            attachment_key = attachment["key"]
            if attachment["classification"] == "ignore":
                attachment_states[attachment_key] = {
                    "completeness": "metadata_only",
                    "ignored": True,
                    "reason": attachment.get("reason", "unsupported format or configured ignore"),
                }
                if (
                    self.config.data.get("attachments", {}).get("overrides", {}).get(attachment_key)
                    != "ignore"
                ):
                    unavailable[attachment_key] = attachment.get(
                        "reason", "unsupported attachment format"
                    )
                continue
            entry = {
                "source_fingerprint": attachment.get("sha256"),
                "classification": attachment["classification"],
                "completeness": "metadata_only",
                "recipe": stage_recipe(self.config, "literature"),
            }
            attachment_states[attachment_key] = entry
            if attachment.get("error"):
                unavailable[attachment_key] = attachment["error"]
                entry["error"] = attachment["error"]
                self.save(state)
                continue
            try:
                path = Path(attachment["path"])
                extracted = [
                    {**p, "classification": attachment["classification"]}
                    for p in processor.extract(path, attachment_key, attachment["sha256"])
                ]
                if file_hash(path) != attachment["sha256"]:
                    raise VaultError("PDF changed while extracting; retry sync")
                issue = coverage_error(extracted)
                entry.update(
                    completeness="partial",
                    extraction="partial" if issue else "complete",
                    summary="pending",
                    page_processing=page_coverage(extracted),
                    pages=[p["locator"] for p in usable_pages(extracted)],
                )
                pages.extend(extracted)
                if issue:
                    unavailable[attachment_key] = issue
                if not usable_pages(extracted):
                    entry.update(summary="unavailable", error=issue)
                    self.save(state)
                    continue
                result = processor.summarize(
                    "literature",
                    {
                        "item_key": key,
                        "metadata": item["metadata"],
                        "pages": extracted,
                        "attachments": [attachment],
                        "annotations": item.get("annotations", []),
                    },
                )
                if file_hash(path) != attachment["sha256"]:
                    raise VaultError("PDF changed while summarizing; retry sync")
                summaries.append(result)
                labels.append(
                    f"{attachment['classification'].capitalize()} attachment {attachment_key}"
                )
                entry.update(
                    completeness="partial" if issue else "complete",
                    summary="complete",
                    error=issue,
                )
            except (
                AuthenticationError,
                IntegrationError,
                AllowanceExhausted,
                OperationDeferred,
                RateLimited,
            ):
                raise
            except (VaultError, OSError) as exc:
                errors[attachment_key] = str(exc)
                entry.update(completeness="failed", error=str(exc))
            self.save(state)
        # Attachment keys absent from the latest verified parent are retained as historical records.
        current = {a["key"] for a in item["attachments"]}
        for attachment_key, record in attachment_states.items():
            record["present"] = attachment_key in current
        if not summaries:
            old["completeness"] = (
                "partial"
                if any(r.get("incomplete") for r in pages)
                else "failed"
                if errors
                else "metadata_only"
            )
            return None, pages, errors, unavailable
        try:
            result = processor.combine("literature", summaries, attachment_labels=labels)
        except (AuthenticationError, AllowanceExhausted, OperationDeferred, RateLimited):
            raise
        except (VaultError, OSError) as exc:
            errors["consolidation"] = str(exc)
            # Detailed validated attachment results remain usable without claiming a full overview.
            result = {
                "title": summaries[0]["title"],
                "summary": "Parent consolidation incomplete; validated attachment summaries follow.\n\n"
                + "\n\n".join(
                    f"### {label}\n\n{s['summary']}" for label, s in zip(labels, summaries)
                ),
                "evidence": [e for s in summaries for e in s["evidence"]],
                "claims": [c for s in summaries for c in s["claims"]],
            }
            processor.remember(result, [w for s in summaries for w in processor.warnings_for(s)])
        complete = not errors and not unavailable
        old["completeness"] = "complete" if complete else "partial"
        if not complete:
            verification = processor.warnings_for(result)
            result = deepcopy(result)
            result["summary"] = (
                "Processing coverage: partial. Scientific statements below concern only the processed "
                "pages and attachments. Unprocessed pages and missing or failed supplements were not read.\n\n"
                + result["summary"]
                + "\n\nIncomplete coverage: "
                + "; ".join(f"{k}: {v}" for k, v in sorted({**errors, **unavailable}.items()))
            )
            processor.remember(result, verification)
        return result, pages, errors, unavailable

    def overview_paper(self, key, item, old, processor, state):
        """Summary-only parent: one bounded request over the opening pages, no detail.

        Readable main attachments are preferred (all readable ones when none is main).
        Their pages are supplied in order up to processing.overview_chars; later pages and
        the remaining attachments are not read, and the note says so. Headings detected
        in the native text of all pages accompany the request as untrusted navigational
        hints. OCR runs only until the opening pages supply overview_chars of text.
        """
        attachment_states = old.setdefault("attachment_processing", {})
        extracted, errors, unavailable, all_pages = {}, {}, {}, []
        for attachment in item["attachments"]:
            attachment_key = attachment["key"]
            if attachment["classification"] == "ignore":
                attachment_states[attachment_key] = {
                    "completeness": "metadata_only",
                    "ignored": True,
                    "reason": attachment.get("reason", "unsupported format or configured ignore"),
                }
                if (
                    self.config.data.get("attachments", {}).get("overrides", {}).get(attachment_key)
                    != "ignore"
                ):
                    unavailable[attachment_key] = attachment.get(
                        "reason", "unsupported attachment format"
                    )
                continue
            entry = {
                "source_fingerprint": attachment.get("sha256"),
                "classification": attachment["classification"],
                "completeness": "metadata_only",
                "recipe": stage_recipe(self.config, "overview"),
            }
            attachment_states[attachment_key] = entry
            if attachment.get("error"):
                unavailable[attachment_key] = attachment["error"]
                entry["error"] = attachment["error"]
                continue
            try:
                path = Path(attachment["path"])
                pages = [
                    {**p, "classification": attachment["classification"]}
                    # OCR only what the overview can use: its opening pages.
                    for p in processor.extract(
                        path,
                        attachment_key,
                        attachment["sha256"],
                        ocr_chars=self.config.processing("overview_chars"),
                    )
                ]
                if file_hash(path) != attachment["sha256"]:
                    raise VaultError("PDF changed while extracting; retry sync")
            except (VaultError, OSError) as exc:
                errors[attachment_key] = str(exc)
                entry.update(completeness="failed", error=str(exc))
                continue
            entry["page_processing"] = page_coverage(pages)
            all_pages.extend(pages)
            if usable_pages(pages):
                extracted[attachment_key] = (attachment, pages)
            else:
                unavailable[attachment_key] = coverage_error(pages) or "no extractable text"
                entry.update(summary="unavailable", error=unavailable[attachment_key])
        self.save(state)
        chosen = [k for k, (a, _) in extracted.items() if a["classification"] == "main"] or list(
            extracted
        )
        if not chosen:
            old["completeness"] = (
                "partial"
                if any(p.get("incomplete") for p in all_pages)
                else "failed"
                if errors
                else "metadata_only"
            )
            return None, all_pages, errors, unavailable
        source_pages = [p for k in chosen for p in usable_pages(extracted[k][1])]
        header = {
            "item_key": key,
            "metadata": item["metadata"],
            "attachments": [extracted[k][0] for k in chosen],
            "processing_stage": "summary-only overview: opening pages only; later pages were not read",
        }
        budget = payload_budget(self.config, "overview")
        hints = outline(source_pages)
        if size(hints) > budget // 8:
            hints = [h for h in hints if h["level"] == 1]
        while hints and size(hints) > budget // 8:
            hints = hints[: len(hints) // 2]
        if hints:
            header["source_outline_hints"] = hints
        window = next(
            processor.batches(
                "overview", header, source_pages, self.config.processing("overview_chars")
            )
        )["pages"]

        def request(window):
            read = {}
            for record in window:
                read.setdefault(record["source"], []).append(record["locator"])
            coverage = []
            for source, locators in read.items():
                pages = extracted[source][1]
                last = window[max(i for i, r in enumerate(window) if r["source"] == source)]
                whole = next(p for p in pages if p["locator"] == last["locator"])
                coverage.append(
                    {
                        "source": source,
                        "first": locators[0],
                        "last": locators[-1],
                        "last_in_part": last.get("character_offset", 0) + len(last["text"])
                        < len(whole["text"]),
                        "total_pages": len(pages),
                    }
                )
            supplied = {(r["source"], r["locator"]) for r in window}
            processing = [
                c
                for k in chosen
                for c in page_coverage(extracted[k][1])
                if (c["source"], c["locator"]) in supplied
            ]
            return {
                **header,
                "overview_coverage": coverage,
                "page_processing": processing,
                "pages": window,
            }

        payload = request(window)
        while len(window) > 1 and not fits(self.config, "overview", payload):
            window = window[:-1]
            payload = request(window)
        result = processor.run("overview", payload)
        for k in chosen:
            attachment = extracted[k][0]
            if file_hash(Path(attachment["path"])) != attachment["sha256"]:
                raise VaultError("PDF changed while summarizing; retry sync")
        # Unreadable pages within the supplied range are disclosed; later pages were never due.
        unreadable = []
        for k in chosen:
            pages = extracted[k][1]
            supplied = [r["locator"] for r in window if r["source"] == k]
            if supplied:
                end = next(i for i, p in enumerate(pages) if p["locator"] == supplied[-1])
                unreadable.extend(p for p in pages[: end + 1] if not usable_pages([p]))
            attachment_states[k].update(
                completeness="summary_only",
                summary="overview",
                pages=list(dict.fromkeys(supplied)),
            )
        skipped = sorted(set(extracted) - set(chosen))
        for k in skipped:
            attachment_states[k].update(summary="not read (summary-only)")
        spans = []
        for c in payload["overview_coverage"]:
            span = c["first"] if c["first"] == c["last"] else f"{c['first']} to {c['last']}"
            spans.append(
                f"{c['source']}: {span} of {c['total_pages']} pages"
                + (f" ({c['last']} only in part)" if c["last_in_part"] else "")
            )
        notice = (
            "Summary-only overview. This work is excluded from detailed analysis, concept "
            "extraction and conceptual linking; record relationships manually in your own "
            "notes. Only these opening pages were supplied to the overview agent: "
            + "; ".join(spans)
            + ". Later pages were not read."
        )
        if skipped:
            notice += " Attachments not read: " + ", ".join(
                f"{k} ({extracted[k][0]['classification']})" for k in skipped
            )
            notice += "."
        verification = processor.warnings_for(result)
        result = deepcopy(result)
        result["summary"] = notice + "\n\n" + result["summary"]
        if errors or unavailable:
            result["summary"] += "\n\nIncomplete coverage: " + "; ".join(
                f"{k}: {v}" for k, v in sorted({**errors, **unavailable}.items())
            )
        processor.remember(result, verification)
        old["completeness"] = "partial" if errors or unavailable else "summary_only"
        return result, [*window, *unreadable], errors, unavailable

    def pending_concepts(self, proposals: dict, notes: dict) -> list[dict]:
        """New concepts proposed by pending link reviews and not created yet.

        Linking batches run one focus fragment at a time, so without these a later
        batch only sees concepts that already exist and proposes near-duplicates of
        concepts an earlier batch proposed.
        """
        concepts = {}
        for record in proposals.values():
            payload = record["payload"]
            concept = payload.get("target_concept") if record["kind"] == "link" else None
            if (
                not concept
                or payload["target"] in notes
                or record.get("applied")
                or record.get("superseded_by")
                or record.get("resolution")
                or record.get("archived_at")
            ):
                continue
            decision = record.get("decision", "pending")
            try:
                meta, _ = frontmatter(inside(self.root, record["path"]).read_text(encoding="utf-8"))
                decision = meta.get("status", decision)
            except (OSError, VaultError):
                pass
            if decision == "rejected":
                continue
            # Differing definitions for one path are left to consolidation; offer the first.
            entry = concepts.setdefault(
                payload["target"],
                {
                    "path": payload["target"],
                    "title": concept["title"],
                    "definition": concept["body"],
                    "proposed_relationships": [],
                },
            )
            # Later jobs of the same run see what is already proposed, so they do not
            # repeat a relationship or add a second type for the same source and concept.
            proposed = {"source": payload["source"], "relationship": payload["relationship"]}
            if proposed not in entry["proposed_relationships"]:
                entry["proposed_relationships"].append(proposed)
        for entry in concepts.values():
            entry["proposed_relationships"].sort(key=lambda r: (r["source"], r["relationship"]))
        return [concepts[path] for path in sorted(concepts)]

    def with_pending_concepts(self, payload: dict, pending: list[dict]) -> dict:
        """Add the most relevant pending concepts that fit the linking budget."""
        available = payload_budget(self.config, "linking")
        query = set(terms(" ".join(payload["notes"].values())))
        ranked = sorted(
            pending,
            key=lambda c: (
                -len(query & terms(c["title"] + " " + c["definition"]).keys()),
                c["path"],
            ),
        )
        result = {**payload, "proposed_concepts": []}
        for concept in ranked:
            candidate = {**result, "proposed_concepts": [*result["proposed_concepts"], concept]}
            if size(candidate) <= available:
                result = candidate
        return result if result["proposed_concepts"] else payload

    def resolve_orphan_reviews(self, state, reviews, reportable, changes):
        """Close pending orphan reviews whose note is no longer a reportable orphan.

        A note gains links, gets a relationship proposed, or disappears: the advisory
        no longer applies. The review moves to history; nothing else changes.
        """
        for pid, record in state["proposals"].items():
            payload = record.get("payload") or {}
            if (
                record["kind"] != "revision"
                or payload.get("reason") != "Orphaned note"
                or payload.get("note") in reportable
                or (reviews.get(pid) or {}).get("status") != "pending"
                or record.get("applied")
                or record.get("resolution")
                or record.get("superseded_by")
                or record.get("archived_at")
            ):
                continue
            record["resolution"] = {"code": "no_longer_orphaned", "resolved_at": now()}
            text = changes.get(record["path"])
            if text is None:
                text = inside(self.root, record["path"]).read_text(encoding="utf-8")
            meta, body = frontmatter(text)
            changes[record["path"]] = markdown(
                {**meta, "resolved": "no_longer_orphaned"},
                body + RESOLVED_ORPHAN,
            )

    def reasoning_changes(self, result, payload, state, notes):
        """Validate against both the retrieved context and current full notes before caching."""
        if result.get("consolidations"):
            raise VaultError("Consolidations require an explicit concept review request")
        registry, changes = deepcopy(state["proposals"]), {}
        proposed = {c["path"]: c for c in payload.get("proposed_concepts", [])}
        for candidate in result.get("links", []):
            if any(
                summary_only(notes.get(endpoint, ""))
                for endpoint in (candidate["source"], candidate["target"])
            ):
                # The user links summary-only works manually; they are never proposed.
                continue
            reused = proposed.get(candidate["target"])
            if reused and candidate["target_concept"] is None and candidate["target"] not in notes:
                # Reusing a pending concept by its exact path: carry the pending
                # definition so both reviews create one identical concept.
                candidate = {
                    **candidate,
                    "target_concept": {"title": reused["title"], "body": reused["definition"]},
                }
            warnings = validate_note_evidence(candidate["evidence"], payload["notes"])
            link_proposal(candidate, registry, notes, changes, warnings)
        for revision in result.get("revisions", []):
            if revision["note"] not in payload["notes"]:
                raise VaultError("Revision targets a note outside retrieved context")
            warnings = validate_note_evidence(
                revision["evidence"], payload["notes"]
            ) + validate_note_evidence(revision["evidence"], notes)
            if not reviewable_revision(revision, payload["notes"]):
                continue
            if warnings:
                revision = {**revision, "validation_warnings": warnings}
            proposal("revision", revision, registry, notes, changes)
        return registry, changes

    def store_passages(self, key, fingerprint, pages):
        name = f".pipeline/cache/documents/{digest([key, fingerprint])}.json"
        atomic(inside(self.root, name), json.dumps(usable_pages(pages), ensure_ascii=False))
        return name

    def _commit_checked(self, changes: dict) -> None:
        if read_notes(self.root) != self._baseline_notes:
            raise VaultError(
                "Notes changed during processing; staged results were not integrated. Retry sync."
            )
        for name, before in self._baseline_files.items():
            if (
                not inside(self.root, name).exists()
                or inside(self.root, name).read_bytes() != before
            ):
                raise VaultError(f"File changed during processing: {name}; retry sync")
        for name in changes:
            if (
                name.startswith(("Reviews/", ".pipeline/review_history/"))
                and name not in self._baseline_files
                and inside(self.root, name).exists()
            ):
                raise VaultError(f"Review path already exists: {name}")
        commit(self.root, changes)

    def review_status(self) -> dict:
        state = deepcopy(self.state())
        reviews = read_reviews(self.root, state["proposals"])
        notes = read_notes(self.root)
        migrate_matching_dependencies(state["proposals"], notes)
        return {
            **readiness(self.root, state, notes, reviews, self.config),
            "history": [
                {
                    "id": p,
                    "path": r["path"],
                    "decision": reviews[p]["status"],
                    "outcome": r.get("application_outcome"),
                    "archived_at": r.get("archived_at"),
                }
                for p, r in state["proposals"].items()
                if r.get("archived_at")
            ],
        }

    def refresh_review(self, pid: str) -> dict:
        """Register a new pending version; never copy an earlier approval."""
        state = deepcopy(self.state())
        self.baseline(state)
        reviews = read_reviews(self.root, state["proposals"])
        notes = read_notes(self.root)
        record = state["proposals"].get(pid)
        if record and record.get("resolution"):
            return {
                "outcome": "already_closed",
                "review": record["path"],
                "path": record["payload"]["source"],
                "status": reviews[pid]["status"],
                "message": "This review is already closed. Its original decision remains in Review History.",
            }
        if not record or record["applied"] or record.get("superseded_by"):
            raise VaultError("Choose an active, unapplied review to refresh")
        if reviews[pid]["status"] == "rejected":
            raise VaultError("Rejected reviews are not refreshed automatically")
        changes = {}
        if record["kind"] == "link":
            payload = {
                k: v
                for k, v in record["payload"].items()
                if k not in {"revised_from", "validation_warnings"}
            }
            replacement = link_proposal(
                {**payload, "revised_from": pid}, state["proposals"], notes, changes
            )
            if replacement is None:
                concept = payload.get("target_concept")
                if concept:
                    catalog = concept_catalog(notes, state["proposals"], reviews)
                    current = catalog.get(payload["target"])
                    if (
                        not current
                        or not current["existing"]
                        or current["variants"][0] != concept
                        or current.get("scope_additions")
                    ):
                        return {
                            "outcome": "concept_comparison_needed",
                            "review": record["path"],
                            "path": record["path"],
                            "target": payload["target"],
                            "status": reviews[pid]["status"],
                            "message": "The relationship already exists, but this review proposes different concept definition text. It remains active: use Suggest consolidation in Review Readiness to compare the definitions.",
                        }
                record["resolution"] = {
                    "code": "already_represented",
                    "resolved_at": now(),
                    "source": payload["source"],
                    "target": payload["target"],
                    "relationship": payload["relationship"],
                    "observed_source_hash": digest(notes[payload["source"]]),
                }
                meta, body = frontmatter(
                    inside(self.root, record["path"]).read_text(encoding="utf-8")
                )
                changes[record["path"]] = markdown(
                    {**meta, "resolved": "already_represented"},
                    body
                    + "\n\n## Resolution\n\nThe exact source, target and relationship type are already represented in the source note. "
                    "Refresh closed this duplicate without applying or approving its draft. The original decision and proposal remain in history.\n",
                )
                self.save(state, changes)
                return {
                    "outcome": "already_represented",
                    "review": record["path"],
                    "path": payload["source"],
                    "source": payload["source"],
                    "target": payload["target"],
                    "relationship": payload["relationship"],
                    "status": reviews[pid]["status"],
                    "applied": False,
                    "message": "This relationship already exists. The duplicate review moved to history; no scientific notes or approval decisions were changed.",
                }
        elif record["kind"] == "claim":
            context = record["claim_context"]
            if claim_sources_changed(self.config, context):
                raise VaultError("Claim source changed; synchronize it before refreshing its draft")
            current = state[context["category"]].get(context["key"], {})
            if (
                current.get("claim_review") != pid
                or current.get("fingerprint") != context["fingerprint"]
            ):
                raise VaultError("A newer source draft exists; review that draft instead")
            replacement = claim_proposal(
                record["payload"]["draft"],
                record["payload"]["validation_warnings"],
                context,
                state["proposals"],
                notes,
                changes,
                pid,
            )
            current["claim_review"] = replacement
        else:
            raise VaultError(
                "Only link and claim reviews can be refreshed; request a new consolidation for changed concepts"
            )
        record["superseded_by"] = replacement
        meta, body = frontmatter(inside(self.root, record["path"]).read_text(encoding="utf-8"))
        changes[record["path"]] = markdown({**meta, "superseded_by": replacement}, body)
        self.save(state, changes)
        return {
            "superseded": pid,
            "replacement": replacement,
            "path": state["proposals"][replacement]["path"],
            "status": "pending",
        }

    def reconsider_review(self, pid, evidence_note, evidence_quote):
        """Explicit human request with a new, verified supporting excerpt."""
        state = deepcopy(self.state())
        self.baseline(state)
        reviews = read_reviews(self.root, state["proposals"])
        record = state["proposals"].get(pid)
        if (
            not record
            or record["kind"] not in {"link", "revision"}
            or reviews[pid]["status"] != "rejected"
        ):
            raise VaultError("Choose a rejected link or advisory revision")
        notes = read_notes(self.root)
        evidence = {"note": evidence_note, "quote": evidence_quote}
        if not evidence_note or not evidence_quote or validate_note_evidence([evidence], notes):
            raise VaultError(
                "Supply a new exact excerpt using --evidence-note and --evidence-quote"
            )
        if evidence in record["payload"]["evidence"]:
            raise VaultError("Reconsideration needs a new supporting excerpt")
        payload = {
            **record["payload"],
            "evidence": [*record["payload"]["evidence"], evidence],
            "revised_from": pid,
        }
        changes = {}
        replacement = (
            link_proposal(payload, state["proposals"], notes, changes)
            if record["kind"] == "link"
            else proposal("revision", payload, state["proposals"], notes, changes)
        )
        if replacement is None:
            raise VaultError("Relationship is already represented")
        self.save(state, changes)
        return {
            "replacement": replacement,
            "path": state["proposals"][replacement]["path"],
            "status": "pending",
        }

    def keep_concepts_separate(self, group_id: str) -> dict:
        """Record the user's decision that a candidate group's concepts are distinct.

        No inference and no note changes: the exact compared definitions are recorded,
        so the group is not offered again until a definition or alias changes.
        """
        from itertools import combinations

        state = deepcopy(self.state())
        self.baseline(state)
        notes = read_notes(self.root)
        reviews = read_reviews(self.root, state["proposals"])
        groups = candidate_groups(
            notes, state["proposals"], reviews, state.get("concept_distinctions")
        )
        group = next((g for g in groups if g["id"] == group_id), None)
        if group is None:
            raise VaultError("Concept candidates changed; reopen Review Readiness")
        if len(group["members"]) < 2:
            raise VaultError(
                "Several definitions share one concept path: merge them, or give them "
                "distinct paths through link revisions"
            )
        if group.get("settled_by"):
            raise VaultError(
                "An agent suggestion for these concepts awaits your decision: "
                + state["proposals"][group["settled_by"]]["path"]
                + ". Reject it first to decide yourself."
            )
        signatures = sorted(m["signature"] for m in group["members"])
        decision = "user:" + digest(signatures)[:24]
        state.setdefault("concept_decisions", {})[decision] = {
            "decision": "keep-separate",
            "decided_by": "user",
            "decided_at": now(),
            "members": [
                {"path": m["path"], "signature": m["signature"], "variants": m["variants"]}
                for m in group["members"]
            ],
        }
        distinctions = state.setdefault("concept_distinctions", {})
        for pair in combinations(signatures, 2):
            distinctions[digest(sorted(pair))] = decision
        self.save(state)
        paths = [m["path"] for m in group["members"]]
        return {
            "outcome": "kept_separate",
            "group": group_id,
            "members": paths,
            "message": "Kept separate: " + ", ".join(paths) + ". No notes or links changed.",
        }

    def suggest_consolidation(
        self, group_id: str | None = None, members=None, merge: bool = False
    ) -> dict:
        from .consolidations import register_consolidation

        state = deepcopy(self.state())
        self.baseline(state)
        notes = read_notes(self.root)
        reviews = read_reviews(self.root, state["proposals"])
        if members:
            catalog = concept_catalog(notes, state["proposals"], reviews)
            paths = sorted(set(members))
            if len(paths) < 2 or any(p not in catalog for p in paths):
                raise VaultError("Select at least two distinct existing or proposed concept paths")
            chosen = [catalog[p] for p in paths]
            group = {
                "id": digest(sorted(m["signature"] for m in chosen))[:24],
                "members": chosen,
                "reason": "Explicitly selected for comparison; selection does not establish equivalence.",
            }
        else:
            groups = candidate_groups(
                notes, state["proposals"], reviews, state.get("concept_distinctions")
            )
            group = next((g for g in groups if g["id"] == group_id), None)
        if group is None:
            raise VaultError("Concept candidates changed; reopen Review Readiness")
        sources = {
            state["proposals"][pid]["payload"]["source"]
            for m in group["members"]
            for pid in m["proposals"]
        }
        context = {m["path"] for m in group["members"] if m["existing"]} | sources
        payload = {
            "consolidation_request": group,
            "notes": {p: notes[p] for p in sorted(context)},
            "related_links": [
                state["proposals"][pid]["payload"]
                for m in group["members"]
                for pid in m["proposals"]
            ],
        }
        if merge:
            # The user decided these are one concept; the agent drafts the merge.
            payload["requested_operation"] = "merge"
        processor = Processor(self.config, self.agent, reasoning_recipe(self.config), self.progress)
        if isinstance(self.agent, LLMRunner):
            self.agent.authenticate(["consolidation"])
        elif hasattr(self.agent, "authenticate"):
            self.agent.authenticate()

        def check(result):
            suggestions = result.get("consolidations", [])
            if len(suggestions) != 1:
                raise VaultError("Return exactly one consolidation suggestion")
            if merge and suggestions[0]["operation"] != "merge":
                raise VaultError("The requested merge was answered with another operation")
            # Validation uses a temporary registry; a rejected result never reaches the queue.
            register_consolidation(suggestions[0], group, deepcopy(state), notes, {})

        result = processor.run("consolidation", payload, check)
        changes = {}
        pid = register_consolidation(result["consolidations"][0], group, state, notes, changes)
        if pid in reviews and (
            reviews[pid]["status"] != "pending" or state["proposals"][pid]["applied"]
        ):
            raise VaultError(
                "This exact consolidation has already been decided; inspect its history before requesting a different proposal"
            )
        for other, record in state["proposals"].items():
            if (
                other != pid
                and record["kind"] == "consolidation"
                and not record["applied"]
                and not record.get("superseded_by")
                and reviews.get(other, {}).get("status") != "rejected"
                and record["payload"]["members"] == state["proposals"][pid]["payload"]["members"]
            ):
                record["superseded_by"] = pid
                meta, body = frontmatter(
                    inside(self.root, record["path"]).read_text(encoding="utf-8")
                )
                changes[record["path"]] = markdown({**meta, "superseded_by": pid}, body)
        # Tidying compares a group of similar concepts once.
        state.setdefault("suggested_concept_groups", {})[group["id"]] = pid
        self.save(state, changes)
        return {"proposal": pid, "path": state["proposals"][pid]["path"], "status": "pending"}

    def apply(
        self, dry_run: bool = False, proposal_ids=None, ready_only=False, plan_token=None
    ) -> dict:
        state = deepcopy(self.state())
        self.baseline(state)
        reviews = read_reviews(self.root, state["proposals"])
        notes = read_notes(self.root)
        migrate_matching_dependencies(state["proposals"], notes)
        report = readiness(self.root, state, notes, reviews, self.config)
        approved = {
            p
            for p, r in state["proposals"].items()
            if not r["applied"]
            and not r.get("superseded_by")
            and not r.get("resolution")
            and reviews[p]["status"] == "approved"
        }
        selected = set(report["ready_ids"]) if ready_only else approved
        if ready_only and not selected and approved and not dry_run:
            raise VaultError(
                "No approved reviews are ready; inspect Review Readiness before applying"
            )
        if proposal_ids is not None:
            selected = set(proposal_ids)
            if not selected or not selected.issubset(approved):
                raise VaultError("Select only active, explicitly approved proposal IDs")
        blocked = [i for i in report["blocked"] if i["id"] in selected]
        can_apply = not blocked
        if blocked and not dry_run:
            raise VaultError(
                "Reviews need attention:\n"
                + "\n".join(f"{i['path']}: {i['reason']}" for i in blocked)
            )
        selected -= {i["id"] for i in blocked}
        changes, previews, destructive = apply_decisions(
            self.root, state, notes, select_reviews(reviews, selected)
        )
        archived = archive_finalized(self.root, state["proposals"], changes)
        token = digest(
            {
                "selected": sorted(selected),
                "changes": changes,
                "decisions": {p: reviews[p] for p in sorted(selected)},
            }
        )
        if plan_token is not None and token != plan_token:
            raise VaultError("Review preview changed; preview this selection again before applying")
        result = {
            "changes": sorted(changes),
            "impact_previews": previews,
            "destructive": destructive,
            "dry_run": dry_run,
            "archived_reviews": len(archived),
            "readiness": report,
            "selected_ids": sorted(selected),
            "can_apply": can_apply,
            "plan_token": token,
            "skipped": [
                i
                for i in report["items"]
                if i["decision"] == "approved" and i["id"] not in selected
            ],
            "diffs": {
                name: "".join(
                    difflib.unified_diff(
                        (
                            inside(self.root, name).read_text(encoding="utf-8")
                            if inside(self.root, name).exists()
                            else ""
                        ).splitlines(True),
                        (text or "").splitlines(True),
                        fromfile="before/" + name,
                        tofile="after/" + name,
                    )
                )
                for name, text in changes.items()
            },
        }
        if dry_run:
            return result
        if state.get("concept_registry"):
            concept_registry = Registry(state["concept_registry"])
            for name in set(concept_registry.data["documents"]) - notes.keys():
                concept_registry.remove(name)
            concept_registry.reviewed(state["proposals"], notes)
            # A link approval has already reviewed its proposed concept definition.
            # Index it deterministically rather than re-infer the same definition.
            # Progress is per note, so this also holds while other notes are unfinished.
            current_recipe = reasoning_recipe(self.config)
            graph_clean = graph_signature(self._baseline_notes, current_recipe) == state.get(
                "graph_digest"
            )
            if all(state["proposals"][p]["kind"] in {"link", "revision"} for p in selected) and (
                graph_clean or state.get("graph_recipe") == current_recipe
            ):

                class IndexOnly:
                    full = False

                    def run(self, role, payload, validator):
                        return {"concepts": []}

                created = notes.keys() - self._baseline_notes.keys()
                for name in sorted(created):
                    text = scientific_text(notes[name])
                    concept_registry.update(
                        self.config, name, text, {"note_fingerprint": digest(text)}, IndexOnly()
                    )
                    # Its definition was reviewed with the link, but its relationships
                    # to other notes were not: the next sync runs linking on it alone.
                    state.setdefault("link_focus", {})[name] = digest(text)
                if graph_clean:
                    state["graph_notes"] = {
                        n: digest(scientific_text(t)) for n, t in notes.items() if n not in created
                    }
                    state["graph_recipe"] = current_recipe
                    if not created:
                        state["graph_digest"] = graph_signature(notes, current_recipe)
        updated = self.merged_reviews(state, changes)
        changes["Home.md"] = self.dashboard(state, updated, notes=notes)
        changes[STATE] = json.dumps(state, ensure_ascii=False, indent=2)
        if destructive:
            result["backup"] = checkpoint(self.root, changes)
            # Persist the exact preview before deleting any note.
            atomic(inside(self.root, ".pipeline/last-impact.json"), json.dumps(result, indent=2))
        self._commit_checked(changes)
        self.log("apply", result)
        return result

    def status(self) -> dict:
        state = self.state()
        reviews = read_reviews(self.root, state["proposals"])
        notes = read_notes(self.root)
        documents = {}
        for category, records in (("papers", state["papers"]), ("works", state["works"])):
            documents[category] = {
                status: sorted(
                    k
                    for k, record in records.items()
                    if record.get("status", "successful") == status
                )
                for status in ("successful", "pending", "skipped", "failed")
            }
        return {
            "last_success": state["last_success"],
            "last_attempt": state.get("last_attempt"),
            "active_papers": len(state["membership"]),
            "processed_papers": sum(p.get("processed", False) for p in state["papers"].values()),
            "works": len(state["works"]),
            "documents": documents,
            "completeness": {
                coverage: sorted(
                    k
                    for k, record in state["papers"].items()
                    if record.get(
                        "completeness", "complete" if record.get("processed") else "metadata_only"
                    )
                    == coverage
                )
                for coverage in ("metadata_only", "partial", "complete", "failed")
            },
            "attachments": {
                k: r.get("attachment_processing", {}) for k, r in state["papers"].items()
            },
            "manuscript_processing": {
                k: {
                    "completeness": r.get("completeness"),
                    "page_processing": r.get("page_processing", []),
                }
                for k, r in state["works"].items()
            },
            "concept_registry": {
                k: len(state.get("concept_registry", {}).get(k, {}))
                for k in ("documents", "concepts", "reviewed_relationships")
            },
            "progress": read_json(inside(self.root, ".pipeline/progress.json")),
            "last_report": state.get("last_report"),
            "task_status": (state.get("last_report") or {}).get("task_status", {}),
            "usage_by_agent": (state.get("last_report") or {}).get("usage_by_agent", {}),
            "provider_interruptions": (state.get("last_report") or {}).get(
                "provider_interruptions", {}
            ),
            "resume_instructions": (state.get("last_report") or {}).get("resume_instructions"),
            "deferred_operations": deferred_operations(self.root),
            "status": self.synchronization_status(state, reviews, notes),
            "review_summaries": self.config.review_summaries,
            # Summaries whose source changed since; only an explicit re-summary redoes them.
            "source_changed": [
                {
                    "id": key if category == "papers" else f"work:{key}",
                    "key": key,
                    "note": record.get("note"),
                    "title": str(
                        (
                            (record.get("metadata") or {}).get("data")
                            or record.get("metadata")
                            or {}
                        ).get("title")
                        or key
                    ),
                }
                for category in ("papers", "works")
                for key, record in sorted(state[category].items())
                if record.get("source_changed")
            ],
            "review_history": [
                {
                    "id": p,
                    "path": r["path"],
                    "decision": r.get("decision"),
                    "outcome": r.get("application_outcome"),
                }
                for p, r in state["proposals"].items()
                if r.get("archived_at")
            ],
            "completed_operations": (state.get("last_report") or {}).get("completed_operations", 0),
            "processing_failures": (state.get("last_report") or {}).get("processing_failures", 0),
            "background_runs": [
                read_json(inside(self.root, path.relative_to(self.root).as_posix()))
                for path in sorted(
                    inside(self.root, ".pipeline/runs").glob("*.json"),
                    key=lambda p: p.stat().st_mtime,
                    reverse=True,
                )[:5]
            ],
            "document_errors": {
                k: p["error"]
                for records in (state["papers"], state["works"])
                for k, p in records.items()
                if p.get("error")
            },
            "reasoning_pending": bool(state.get("graph_error"))
            or state.get("graph_digest") != graph_signature(notes, reasoning_recipe(self.config)),
            "reasoning_error": state.get("graph_error"),
            "pending": counts(reviews, state["proposals"]),
            "pending_claim_reviews": counts(reviews, state["proposals"])["claim"],
            "pending_link_reviews": counts(reviews, state["proposals"])["link"],
            "warnings": state["warnings"],
            "transaction_requires_recovery": inside(
                self.root, ".pipeline/transaction.json"
            ).exists(),
        }

    def doctor(self) -> dict:
        checks = {
            "environment": environment(),
            "python": __import__("sys").executable,
            "config_file": str(self.root / "config.yaml"),
            "blocking_errors": [],
            "warnings": [],
            "ocr": ocr_diagnostics(self.config.ocr),
            "pdf_pages": {},
            "extraction_diagnostic_note": "Native text inspection only; doctor does not run OCR. The configured OCR setting is unchanged and applies during synchronization. Availability does not verify language data or recognition quality.",
        }
        if checks["ocr"]["status"] == "unavailable":
            checks["warnings"].append(
                "OCR is enabled but unavailable; usable native text will be retained with partial coverage"
            )
        for package in ("yaml", "pymupdf", "jsonschema"):
            checks[package] = "ok" if importlib.util.find_spec(package) else "missing"
            if checks[package] != "ok":
                checks["blocking_errors"].append(f"Missing Python dependency: {package}")
        try:
            snapshot = self.zotero.snapshot()
            checks["zotero"] = "ok"
            checks["attachments"] = getattr(self.zotero, "attachment_diagnostics", [])
            for key, item in snapshot.items():
                for attachment in item["attachments"]:
                    if attachment.get("error"):
                        checks["warnings"].append(
                            f"Paper {key}, attachment {attachment['key']}: {attachment['error']}"
                        )
                    elif attachment["classification"] == "ignore":
                        checks["warnings"].append(
                            f"Attachment {attachment['key']}: ignored or unsupported format"
                        )
                    elif checks["pymupdf"] == "ok":
                        try:
                            pages = inspect_pdf(
                                Path(attachment["path"]),
                                attachment["key"],
                                self.config.ocr,
                            )
                            checks["pdf_pages"][attachment["key"]] = page_coverage(pages)
                            issue = coverage_error(pages)
                            if issue:
                                checks["warnings"].append(
                                    f"Attachment {attachment['key']}: {issue}"
                                )
                        except (VaultError, OSError) as exc:
                            checks["warnings"].append(f"Attachment {attachment['key']}: {exc}")
                if not any(a["classification"] != "ignore" for a in item["attachments"]):
                    checks["warnings"].append(f"Paper {key}: no processable PDF")
        except (VaultError, OSError) as exc:
            checks["zotero"] = str(exc)
            checks["blocking_errors"].append(str(exc))
        try:
            registered = self.config.works()
        except VaultError as exc:
            checks["blocking_errors"].append(str(exc))
            registered = []
        checks["manuscripts"] = []
        for work in registered:
            try:
                path = self.config.authorized(work["source_path"])
                document = manuscript(
                    self.config,
                    work,
                    lambda path, source, sha: inspect_pdf(path, source, self.config.ocr),
                )
                issue = coverage_error(document["pages"])
                if issue:
                    checks["warnings"].append(f"Manuscript {work['id']}: {issue}")
                checks["manuscripts"].append(
                    {
                        "id": work["id"],
                        "original": work["source_path"],
                        "resolved_path": str(path),
                        "status": "partial" if issue else "ok",
                        "page_processing": page_coverage(document["pages"]),
                    }
                )
            except (VaultError, OSError) as exc:
                checks["warnings"].append(f"Manuscript {work['id']}: {exc}")
        self.provider_doctor(checks)
        for role in ("literature", "manuscript", "concepts", "linking", "synthesis", "maintenance"):
            if payload_budget(self.config, role) < 1500:
                checks["blocking_errors"].append(
                    f"{role}: input limit cannot fit instructions/schema/output reserve plus source context"
                )
        checks["path_translation"] = (
            "wslpath -u for Windows paths" if environment() == "WSL" else "native"
        )
        if environment() == "WSL":
            checks["wsl_validation"] = {
                "local_api": "reachable" if checks.get("zotero") == "ok" else "unreachable",
                "vault_filesystem": "readable"
                if inside(self.root, "config.yaml").is_file()
                else "unavailable",
                "attachment_access": "validated by opening and hashing accessible files; failures listed individually",
                "networking_mode": "not assumed; loopback API reachability was tested",
            }
        return checks

    def provider_doctor(self, checks):
        if isinstance(self.agent, LLMRunner):
            checks["providers"] = self.agent.diagnostics()
            checks["agent_providers"] = {
                role: self.config.runtime(role)[0]
                for role in (
                    "literature",
                    "overview",
                    "manuscript",
                    "concepts",
                    "linking",
                    "synthesis",
                    "maintenance",
                )
            }
            for provider, record in checks["providers"].items():
                errors = [record[k] for k in ("error", "configuration_error") if record.get(k)]
                if record["required"]:
                    checks["blocking_errors"].extend(f"{provider}: {error}" for error in errors)
                elif errors:
                    checks["warnings"].append(
                        f"Optional {provider} provider unavailable or unconfigured"
                    )
            codex = checks["providers"]["codex"]
            checks["codex_auth"] = codex["authentication"]
            checks["codex"] = codex.get("command")
            checks["codex_flags"] = codex.get("flags", "unavailable")
            return
        # Injected runners implementing the original API remain supported.
        try:
            prefix = self.agent.command_prefix()
            help_result = subprocess.run(
                [*prefix, "exec", "--help"],
                capture_output=True,
                text=True,
                timeout=15,
                cwd=self.root,
            )
            required = ["--ignore-user-config", "--ignore-rules", "--ephemeral", "--output-schema"]
            missing = [flag for flag in required if flag not in help_result.stdout]
            if help_result.returncode or missing:
                raise VaultError("Codex CLI lacks required flags: " + ", ".join(missing))
            checks.update(codex=prefix, codex_flags="ok")
            self.agent.authenticate()
            checks["codex_auth"] = "ok"
        except (VaultError, OSError, subprocess.TimeoutExpired) as exc:
            checks["codex_auth"] = str(exc)
            checks["blocking_errors"].append(str(exc))

    def log(self, command: str, details: dict) -> None:
        path = inside(self.root, ".pipeline/logs/events.jsonl")
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8") as stream:
            stream.write(
                json.dumps({"time": now(), "command": command, **details}, ensure_ascii=False)
                + "\n"
            )

    def report_error(self, message: str) -> None:
        self.log("error", {"error": message})
        try:
            if inside(self.root, ".pipeline/transaction.json").exists():
                return
            state = self.state()
            processor = getattr(self, "current_processor", None)
            state["last_report"] = {
                **getattr(self, "current_plan", {}),
                "status": "failed",
                "complete": False,
                "technical_complete": False,
                "error": message,
                "completed_at": now(),
                # Errors outside a run (applying reviews) are not an operation's run.
                "stage": getattr(self, "current_stage", "apply"),
                "inference_operations": processor.calls if processor else 0,
                "cache_hits": processor.hits if processor else 0,
                "completed_operations": processor.completed_operations if processor else 0,
                "inference_metadata": processor.operations if processor else [],
                "usage_by_agent": processor.usage_by_agent() if processor else {},
                "task_status": processor.tasks.summary() if processor else {},
                "archived_reviews": getattr(self, "archived_reviews", 0),
                "new_proposals": len(
                    set(state["proposals"])
                    - getattr(self, "_run_initial_proposals", set(state["proposals"]))
                ),
            }
            if hasattr(self, "current_stage"):
                record_runs(
                    state,
                    self.current_stage,
                    {"at": state["last_report"]["completed_at"], "complete": False, "failed": True},
                )
            self.last_progress = {"stage": "failed", "error": message}
            self.baseline(state)
            self.save(state)
            atomic(
                inside(self.root, ".pipeline/progress.json"),
                json.dumps({"time": now(), "stage": "failed", "error": message}),
            )
            reviews = read_reviews(self.root, state["proposals"])
            atomic(inside(self.root, "Home.md"), self.dashboard(state, reviews, message))
        except (VaultError, OSError):
            pass  # Never hide the original failure if dashboard/reviews are damaged.
