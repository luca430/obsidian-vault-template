"""One update: read what is new, connect it, and leave reviews for the user to decide.

Every document is saved as soon as it is read, so an interrupted update continues where it
stopped. An update writes no note: notes change only when a review is approved.
"""

from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
from pathlib import Path

from .agents import payload_budget
from .cancellation import check_cancelled
from .config import ROLES, Config
from .connect import (
    BLOCKING,
    link_document,
    match_leads,
    propose_concepts,
    propose_document,
    shared_hubs,
    unify_vocabulary,
)
from .dashboard import counts, next_step
from .dashboard import render as render_dashboard
from .decisions import decide, listing
from .documents import new_note_path, papers, personal_notes, stored_reading, works
from .inference_errors import AllowanceExhausted, InferenceTimeout, OperationDeferred, RateLimited
from .operations import deferred_operations
from .organizing import place_drafts, place_notes, unplaced
from .own_links import add, carried, remove
from .paths import environment
from .processing import Processor
from .recipes import content_recipe, stage_recipe
from .runtimes import LLMRunner
from .sources import coverage_error, inspect_pdf, manuscript, ocr_diagnostics, page_coverage
from .starter import home_template
from .storage import VaultError, atomic, digest, inside, now, read_json, replace_section
from .store import Store, status_of, uses_concept
from .zotero import Zotero

# What a rejected new reading restores, so that the note and its record stay in step.
KEPT = ("role", "source", "decision", "coverage", "shown", "linked", "missing_pages")


class Pipeline:
    def __init__(self, config: Config, zotero=None, agent=None, progress=None):
        self.config, self.root = config, config.root
        self.on_progress = progress
        self.zotero = zotero if zotero is not None else Zotero(config)
        self.agent = agent if agent is not None else LLMRunner(config)
        self.processor = None

    def store(self) -> Store:
        return Store(self.config, self.home)

    def home(self, store) -> str:
        path = inside(self.root, "Home.md")
        text = path.read_text(encoding="utf-8") if path.exists() else home_template(self.root)
        return replace_section(text, "dashboard", render_dashboard(store))

    def progress(self, stage: str, **details) -> None:
        check_cancelled()
        if self.on_progress:
            self.on_progress({"stage": stage, **details})

    # --- update -----------------------------------------------------------------------

    def sync(self, retry: bool = False, reread=(), dry_run: bool = False) -> dict:
        store = self.store()
        store.state["warnings"] = []
        store.locate_notes()
        for role in ROLES:
            if payload_budget(self.config, role) < 1500:
                raise VaultError(f"{role}: max_input_chars leaves no room for a document")
        self.progress("Looking at your documents")
        if getattr(self.zotero, "server", None) is None:
            self.zotero.server = store.state["server"]
        snapshot = self.zotero.snapshot()
        server = self.zotero.server
        if store.state["server"] and server and store.state["server"] != server:
            raise VaultError("This is another Zotero installation; use a new vault for it")
        store.state["server"] = server or store.state["server"]
        self.processor = processor = Processor(
            self.config, self.agent, None, self.progress, dry_run=dry_run, retry=retry
        )
        documents = [
            *sorted(
                papers(self.config, snapshot, processor),
                key=lambda d: (d.metadata["year"] or 9999, d.title, d.identity),
            ),
            *works(self.config, processor, dry_run),
            *personal_notes(store.notes),
        ]
        known = {d.identity for d in documents}
        unknown = sorted(set(reread) - known)
        if unknown:
            raise VaultError(f"Not among the chosen documents: {', '.join(unknown)}")
        self.follow_choice(store, known)
        for d in documents:
            if d.error and store.documents.get(d.identity, {}).get("status") == "read":
                store.warn(f"{d.label}: its source cannot be read now ({d.error}); the note stays")
        reasons = {
            d.identity: reason
            for d in documents
            if (reason := self.reason(store, d, processor, retry, d.identity in reread))
        }
        if dry_run:
            return {
                "dry_run": True,
                "documents": len(documents),
                "to_read": [
                    {"id": d.identity, "label": d.label, "title": d.title, "reason": r}
                    for d in documents
                    if (r := reasons.get(d.identity)) and not d.error
                ],
                "unreadable": {d.identity: d.error for d in documents if d.error},
                "source_changed": self.source_changed(store),
                "warnings": store.state["warnings"],
            }
        if (reasons or self.connections_due(store) or unplaced(store)) and hasattr(
            self.agent, "authenticate"
        ):
            if isinstance(self.agent, LLMRunner):
                self.agent.authenticate(
                    sorted(
                        {d.role for d in documents if d.identity in reasons}
                        | {"selection", "vocabulary", "linking", "concepts", "organizing"}
                    )
                )
            else:
                self.agent.authenticate()
        before = set(store.reviews)
        read, errors, stopped = [], [], None
        try:
            todo = [d for d in documents if d.identity in reasons]
            for number, document in enumerate(todo):
                self.progress(
                    "Reading", reason=document.label, processed=number, remaining=len(todo) - number
                )
                if self.read(store, document, processor, reasons[document.identity]):
                    read.append(document.label)
            if self.connections_due(store):
                errors = self.connect(store, processor)
            if unplaced(store):
                self.progress("Choosing fields and topics")
                try:
                    place_drafts(store, processor)
                except BLOCKING:
                    raise
                except VaultError as exc:
                    # The drafts can be reviewed without; the next update asks again.
                    errors.append(f"Choosing fields and topics: {exc}")
        except BLOCKING as exc:
            stopped = str(exc)
        report = self.report(store, processor, read, errors, stopped, before)
        store.state["last_report"] = report
        if report["complete"]:
            store.state["last_success"] = report["completed_at"]
        report["status"] = status_of(store.state, store.pending())
        store.save()
        self.progress("complete" if report["complete"] else "incomplete")
        self.log("sync", report)
        return report

    def organize(self) -> dict:
        """Look again at the field and topics of existing notes; proposes one review."""
        store = self.store()
        self.processor = processor = Processor(
            self.config, self.agent, None, self.progress, retry=True
        )
        if hasattr(self.agent, "authenticate"):
            if isinstance(self.agent, LLMRunner):
                self.agent.authenticate(["organizing"])
            else:
                self.agent.authenticate()
        self.progress("Choosing fields and topics")
        changes = place_notes(store, processor)
        result = {
            "complete": True,
            "changes": changes,
            "message": None if changes else "Every note already has a fitting field and topics.",
            "pending_reviews": len(store.pending()),
            "usage_by_agent": processor.usage_by_agent(),
            "completed_at": now(),
        }
        self.progress("complete")
        self.log("organize", result)
        return result

    def follow_choice(self, store, known: set[str]) -> None:
        """Withdraw drafts of documents no longer chosen. Notes already written stay."""
        for identity, record in store.documents.items():
            present = identity in known
            record["present"] = present
            if present or record.get("withdrawn"):
                continue
            if record["kind"] == "personal" or record.get("decision") != "approved":
                for review in store.pending(document=identity):
                    store.write_review({**review, "status": "withdrawn", "decided_at": now()})
                record.update(withdrawn=True, decision="rejected")

    def reason(self, store, document, processor, retry: bool, requested: bool) -> str | None:
        """Why this document is read now, or None. A note the user has is never redone
        because its source or the settings changed: that is only reported."""
        record = store.documents.get(document.identity)
        if record is None or record["status"] == "unread":
            return "new"
        if record.get("withdrawn"):
            return "chosen again"
        if requested:
            return "requested"
        changed = document.source is not None and record.get("source") != document.source
        if record["status"] == "read":
            if document.kind == "personal":
                return "note changed" if changed else None
            record["source_changed"] = changed
            if record.get("decision") == "rejected":
                return None
            if record["role"] == "overview" and document.role == "literature":
                return "now read in full"
            settings = record.get("extraction") not in (None, processor.extraction_recipe)
            if record.get("missing_pages") and (changed or settings):
                return "missing pages may be readable now"
            return None
        if retry or changed or record.get("recipe") != stage_recipe(self.config, document.role):
            return "trying again"
        if record["status"] == "unavailable":
            return None if document.source is None else "file available now"
        attempts = record.get("attempts", 0)
        return "trying again" if attempts < self.retry_limit(document.role) else None

    def retry_limit(self, role: str) -> int:
        policy = self.config.runtime(role)[1].get("retry_policy", {})
        return policy.get("max_attempts", self.config.processing("max_retry_attempts"))

    def read(self, store, document, processor, reason: str) -> bool:
        identity = document.identity
        old = store.documents.get(identity) or {}
        record = {
            **old,
            "kind": document.kind,
            "title": document.title,
            "label": document.label,
            "work": document.work,
            "metadata": document.metadata,
            "attachment_titles": document.attachment_titles or {},
            "role": document.role,
            "present": True,
            "recipe": stage_recipe(self.config, document.role),
        }
        had_reading = old.get("status") == "read"
        try:
            if document.source is None:
                raise VaultError(document.error)
            loaded = document.load()
            payload = loaded["payload"]
            if loaded.get("macros"):
                payload = {**payload, "latex_macros": loaded["macros"]}
            processor.full = reason == "requested"
            try:
                result = processor.read(document.role, payload)
            finally:
                processor.full = False
        except BLOCKING:
            raise
        except (VaultError, OSError) as exc:
            message = str(exc)
            store.warn(f"{document.label}: {message}")
            if had_reading and not old.get("withdrawn"):
                # The earlier reading is still good.
                store.documents[identity] = {**old, "error": message}
            else:
                record.update(
                    status="unavailable" if document.source is None else "failed",
                    source=document.source,
                    # Work put off by the provider was not attempted.
                    attempts=old.get("attempts", 0) + (not isinstance(exc, OperationDeferred)),
                    error=message,
                )
                record.pop("withdrawn", None)
                record.setdefault("note", None)
                store.documents[identity] = record
            store.save()
            return False
        for message in loaded["errors"]:
            store.warn(f"{document.label}: {message}")
        previous_reading = store.reading(identity) if had_reading else None
        reading, next_idea = stored_reading(
            result, loaded, previous_reading, record.get("next_idea", 1)
        )
        note = identity.partition(":")[2] if document.kind == "personal" else old.get("note")
        if document.kind != "personal":
            written = note in store.notes
            if not written:
                note = new_note_path(store, document)
            if previous_reading and written:
                # Kept until the user decides on the new reading.
                reading["previous"] = previous_reading.get("previous") or {
                    "reading": {k: v for k, v in previous_reading.items() if k != "document"},
                    "record": {k: old[k] for k in KEPT if k in old},
                }
            for review in store.pending(document=identity):
                store.write_review({**review, "status": "withdrawn", "decided_at": now()})
        record.update(
            note=note,
            status="read",
            source=document.source,
            error=None,
            attempts=0,
            withdrawn=False,
            deleted=False,
            source_changed=False,
            linked=False,
            drafted=False,
            decision=None,
            next_idea=next_idea,
            missing_pages=loaded["missing_pages"],
            ocr_pages=loaded["ocr_pages"],
            coverage=loaded["coverage"],
            extraction=processor.extraction_recipe if loaded["missing_pages"] else None,
            read_at=now(),
        )
        store.documents[identity] = record
        store.write_reading(identity, reading)
        store.save()
        return True

    # --- connections ------------------------------------------------------------------

    def connection_inputs(self, store) -> str:
        return digest(
            [
                sorted((k, r["source"], r["next_idea"]) for k, r in store.read_documents().items()),
                sorted((k, c["status"]) for k, c in store.concepts.items()),
                self.config.processing("concept_threshold"),
                [content_recipe(self.config, r) for r in ("vocabulary", "linking", "concepts")],
                # What the user linked to a concept counts as a use of it.
                *(k for k, v in sorted(store.state["links"].items()) if uses_concept(v)),
            ]
        )

    def connections_due(self, store) -> bool:
        documents = store.read_documents()
        return any(not r.get("linked") for r in documents.values()) or (
            bool(documents or any(c.get("unmatched") for c in store.concepts.values()))
            and store.state.get("connected") != self.connection_inputs(store)
        )

    def connect(self, store, processor) -> list[str]:
        errors = []
        self.progress("Matching concepts")
        try:
            match_leads(store, processor)
            unify_vocabulary(store, processor)
        except BLOCKING:
            raise
        except VaultError as exc:
            # Links can still be found; counting uses the names already known.
            errors.append(f"Matching concepts: {exc}")
        order = {"literature": 0, "manuscript": 1, "personal": 2}
        todo = sorted(
            (k for k, r in store.read_documents().items() if not r.get("linked")),
            key=lambda k: (
                order[store.documents[k]["kind"]],
                store.documents[k]["metadata"].get("year") or 9999,
                store.documents[k]["title"],
                k,
            ),
        )
        for number, identity in enumerate(todo):
            record = store.documents[identity]
            self.progress(
                "Finding links",
                reason=record["label"],
                processed=number,
                remaining=len(todo) - number,
            )
            uses = store.uses()
            hubs = shared_hubs(store, uses, self.config.processing("concept_threshold"))
            try:
                links = link_document(store, processor, identity, uses, hubs)
                record["linked"] = True
            except BLOCKING:
                raise
            except VaultError as exc:
                errors.append(f"Links of {record['label']}: {exc}")
                links = []
            if not record.get("drafted"):
                links = [*carried(store, identity), *links]
            # The summary is reviewable even when its links could not be searched.
            if links or not record.get("drafted"):
                propose_document(store, identity, links)
                record["drafted"] = True
            store.save()
        if not errors:
            self.progress("Developing concepts")
            errors = propose_concepts(store, processor, store.uses())
        if not errors:
            store.state["connected"] = self.connection_inputs(store)
        return errors

    # --- reports ----------------------------------------------------------------------

    def source_changed(self, store) -> list[dict]:
        return [
            {"id": k, "label": r["label"], "title": r["title"], "note": r.get("note")}
            for k, r in sorted(store.documents.items())
            if r.get("source_changed") and r.get("present", True)
        ]

    def problems(self, store) -> list[dict]:
        return [
            {"id": k, "label": r["label"], "title": r["title"], "error": r["error"]}
            for k, r in sorted(store.documents.items())
            if r.get("error") and r.get("present", True) and not r.get("withdrawn")
        ]

    def report(self, store, processor, read, errors, stopped, before) -> dict:
        unfinished = [
            r
            for r in store.documents.values()
            if r["status"] == "failed"
            and r.get("attempts", 0) < self.retry_limit(r["role"])
            and r.get("present")
        ]
        complete = not (errors or stopped or unfinished)
        new = [r for k, r in store.reviews.items() if k not in before and r["status"] == "pending"]
        for message in errors:
            store.warn(message)
        resume = None
        if not complete:
            blocked = processor.blocked_errors.values()
            resume = (
                "Wait for the provider's allowance to reset, then press Update."
                if AllowanceExhausted.code in blocked
                else "Wait a little, then press Update."
                if RateLimited.code in blocked
                else "Raise the timeout or lower the effort in Agent Settings, then press Update."
                if any(o.get("error_type") == InferenceTimeout.code for o in processor.operations)
                else "Press Update again; use Retry failed work if the same problem returns."
            )
        nothing = not read and not new and not processor.calls and complete
        return {
            "complete": complete,
            "read": read,
            "new_reviews": {
                kind: sum(r["kind"] == kind for r in new) for kind in ("paper", "links", "concept")
            },
            "pending_reviews": len(store.pending()),
            "problems": self.problems(store),
            "source_changed": self.source_changed(store),
            "warnings": list(store.state["warnings"]),
            "stopped": stopped,
            "resume_instructions": resume,
            "message": "Nothing new since the last update." if nothing else None,
            "inference_operations": processor.calls,
            "cache_hits": processor.hits,
            "usage_by_agent": processor.usage_by_agent(),
            "task_status": processor.tasks.summary(),
            "evaluation_failures": processor.evaluation_failures,
            "completed_at": now(),
        }

    def status(self) -> dict:
        store = self.store()
        report = store.state["last_report"] or {}
        runs = sorted(
            inside(self.root, ".pipeline/runs").glob("*.json"),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )[:5]
        return {
            "status": status_of(store.state, store.pending()),
            "next_step": next_step(store),
            "counts": counts(store),
            "last_success": store.state["last_success"],
            "last_report": report or None,
            "resume_instructions": report.get("resume_instructions"),
            "problems": self.problems(store),
            "source_changed": self.source_changed(store),
            "documents": [
                {
                    "id": k,
                    "label": r["label"],
                    "title": r["title"],
                    "kind": r["kind"],
                    "note": r.get("note") if r.get("note") in store.notes else None,
                    "status": r["status"],
                    "decision": r.get("decision"),
                    "coverage": r.get("coverage", ""),
                }
                for k, r in sorted(store.documents.items())
                if not r.get("withdrawn") and r["status"] != "unread"
            ],
            "warnings": store.state["warnings"],
            "usage_by_agent": report.get("usage_by_agent", {}),
            "deferred_operations": deferred_operations(self.root),
            "progress": read_json(inside(self.root, ".pipeline/progress.json")),
            "background_runs": [
                read_json(inside(self.root, p.relative_to(self.root).as_posix())) for p in runs
            ],
            "transaction_requires_recovery": inside(
                self.root, ".pipeline/transaction.json"
            ).exists(),
        }

    # --- reviews ----------------------------------------------------------------------

    def reviews(self) -> dict:
        return listing(self.store())

    def decide(self, request) -> dict:
        store = self.store()
        result = decide(store, request)
        store.save()
        self.log("decide", result)
        return {**result, **listing(store)}

    def link(self, action: str, request) -> dict:
        """Write or remove a link as the user asked in the Research Log; asks no agent."""
        store = self.store()
        result = {"add": add, "remove": remove}[action](store, request)
        store.save()
        self.log(f"link {action}", result)
        return result

    # --- diagnostics ------------------------------------------------------------------

    def doctor(self) -> dict:
        """Check every dependency without reading a document or asking an agent."""
        checks = {
            "environment": environment(),
            "python": sys.executable,
            "config_file": str(self.root / "config.yaml"),
            "blocking_errors": [],
            "warnings": [],
            "ocr": ocr_diagnostics(self.config.ocr),
            "pdf_pages": {},
            "extraction_diagnostic_note": "Native text inspection only; OCR runs during Update.",
        }
        blocking, warnings = checks["blocking_errors"], checks["warnings"]
        if checks["ocr"]["status"] == "unavailable":
            warnings.append("OCR is enabled but unavailable; scanned pages will not be read")
        for package in ("yaml", "pymupdf", "jsonschema"):
            checks[package] = "ok" if importlib.util.find_spec(package) else "missing"
            if checks[package] != "ok":
                blocking.append(f"Missing Python dependency: {package}")

        def reader(path, source, sha=None):
            pages = inspect_pdf(Path(path), source, self.config.ocr)
            checks["pdf_pages"][source] = page_coverage(pages)
            return pages

        try:
            snapshot = self.zotero.snapshot()
            checks["zotero"] = "ok"
            checks["chosen_items"] = len(snapshot)
            if not snapshot:
                warnings.append("No paper is chosen yet; choose them in Project Setup")
            checks["attachments"] = getattr(self.zotero, "attachment_diagnostics", [])
            for key, item in snapshot.items():
                used = [a for a in item["attachments"] if a["classification"] != "ignore"]
                if not used:
                    warnings.append(f"Paper {key}: no PDF is attached")
                for attachment in used:
                    issue = attachment.get("error")
                    if not issue:
                        try:
                            issue = coverage_error(reader(attachment["path"], attachment["key"]))
                        except (VaultError, OSError) as exc:
                            issue = str(exc)
                    if issue:
                        warnings.append(f"Paper {key}, attachment {attachment['key']}: {issue}")
        except (VaultError, OSError) as exc:
            checks["zotero"] = str(exc)
            blocking.append(str(exc))
        checks["manuscripts"] = []
        try:
            registered = self.config.works()
        except VaultError as exc:
            blocking.append(str(exc))
            registered = []
        for work in registered:
            try:
                issue = coverage_error(manuscript(self.config, work, reader)["pages"])
                checks["manuscripts"].append({"id": work["id"], "status": issue or "ok"})
            except (VaultError, OSError) as exc:
                issue = str(exc)
            if issue:
                warnings.append(f"Manuscript {work['id']}: {issue}")
        self.provider_doctor(checks)
        for role in ROLES:
            if payload_budget(self.config, role) < 1500:
                blocking.append(f"{role}: max_input_chars leaves no room for a document")
        checks["path_translation"] = (
            "wslpath -u for Windows paths" if environment() == "WSL" else "native"
        )
        return checks

    def provider_doctor(self, checks: dict) -> None:
        if not isinstance(self.agent, LLMRunner):
            try:
                self.agent.authenticate()
                checks["providers"] = "ok"
            except (VaultError, OSError, subprocess.TimeoutExpired) as exc:
                checks["providers"] = str(exc)
                checks["blocking_errors"].append(str(exc))
            return
        checks["providers"] = self.agent.diagnostics()
        checks["agent_providers"] = {role: self.config.runtime(role)[0] for role in ROLES}
        for provider, record in checks["providers"].items():
            errors = [record[k] for k in ("error", "configuration_error") if record.get(k)]
            if record["required"]:
                checks["blocking_errors"].extend(f"{provider}: {error}" for error in errors)
            elif errors:
                checks["warnings"].append(f"{provider} is not available; no agent uses it")

    def log(self, command: str, details: dict) -> None:
        path = inside(self.root, ".pipeline/logs/events.jsonl")
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8") as stream:
            stream.write(
                json.dumps({"time": now(), "command": command, **details}, ensure_ascii=False)
                + "\n"
            )

    def report_error(self, message: str) -> None:
        """Record why a run stopped, from what was last saved."""
        self.log("error", {"error": message})
        try:
            if inside(self.root, ".pipeline/transaction.json").exists():
                return
            store = self.store()
            store.state["last_report"] = {
                "status": "failed",
                "complete": False,
                "error": message,
                "resume_instructions": "Fix the cause, then press Update again.",
                "completed_at": now(),
                "inference_operations": self.processor.calls if self.processor else 0,
                "usage_by_agent": self.processor.usage_by_agent() if self.processor else {},
            }
            store.save()
            atomic(
                inside(self.root, ".pipeline/progress.json"),
                json.dumps({"time": now(), "stage": "failed", "error": message}),
            )
        except (VaultError, OSError):
            pass  # Never hide the original failure behind a damaged state.
