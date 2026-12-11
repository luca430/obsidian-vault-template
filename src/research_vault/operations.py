"""Atomic per-operation receipts; successful outputs precede scientific integration."""

from __future__ import annotations

import json
import os
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .storage import VaultError, VaultFiles, atomic, inside, now, read_json

STATUSES = {"pending", "running", "completed", "failed", "deferred"}
JOURNAL = ".pipeline/operations.json"
RECEIPTS = ".pipeline/operations"
# The status of every receipt, so status need not open each one. Derived state:
# rebuilt whenever the receipts change, and never part of a reset plan.
INDEX = ".pipeline/operation-status.json"
# An index is written only for a receipt folder unchanged for this long, so a later
# change always gives the folder a different modification time.
SETTLED_NS = 5_000_000_000


def journal(root) -> dict:
    """The original aggregate journal; per-task receipts supersede its entries."""
    data = read_json(inside(root, JOURNAL), {"schema": 1, "operations": {}})
    if data.get("schema") != 1 or not isinstance(data.get("operations"), dict):
        raise VaultError("Invalid operation journal; restore it from backup")
    return data


def receipt_ids(files: VaultFiles) -> list[str]:
    return sorted(Path(name).stem for name in files.listing(RECEIPTS) if Path(name).match("*.json"))


def receipt(files: VaultFiles, key: str) -> dict:
    path = files.path(f"{RECEIPTS}/{key}.json")
    record = read_json(path) if path else None
    if not isinstance(record, dict) or record.get("id") != key:
        raise VaultError("Invalid task receipt; restore the affected receipt from backup")
    return record


def check_statuses(records: dict) -> None:
    if any(
        not isinstance(key, str)
        or not re.fullmatch(r"[a-f0-9]{64}", key)
        or not isinstance(r, dict)
        or r.get("status") not in STATUSES
        for key, r in records.items()
    ):
        raise VaultError("Invalid task status in operation journal")


def receipt_statuses(root, files: VaultFiles) -> dict[str, str]:
    """The status of each task receipt, read from the index while the receipt folder
    is unchanged, otherwise from the receipts themselves.

    Receipts are only ever replaced whole (atomic writes, deletions), and each such
    change gives the folder a new modification time; the index records the time and
    the receipt names it describes.
    """
    directory = inside(root, RECEIPTS)
    try:
        before = os.stat(directory).st_mtime_ns
    except (FileNotFoundError, NotADirectoryError):
        return {}
    keys = receipt_ids(files)
    try:
        index = read_json(inside(root, INDEX))
    except VaultError:
        index = None
    if (
        isinstance(index, dict)
        and index.get("schema") == 1
        and index.get("directory_mtime_ns") == before
        and isinstance(index.get("statuses"), dict)
        and sorted(index["statuses"]) == keys
        and all(status in STATUSES for status in index["statuses"].values())
    ):
        return index["statuses"]
    records = {key: receipt(files, key) for key in keys}
    check_statuses(records)
    statuses = {key: record["status"] for key, record in records.items()}
    try:
        if time.time_ns() - before > SETTLED_NS and os.stat(directory).st_mtime_ns == before:
            atomic(
                inside(root, INDEX),
                json.dumps({"schema": 1, "directory_mtime_ns": before, "statuses": statuses}),
            )
    except OSError:
        pass  # Only a cache: a read-only vault still reports its status.
    return statuses


def deferred_operations(root) -> list[dict]:
    """The deferred task records, as OperationStore(root).records lists them, opening
    only the receipts of deferred tasks once the index is current."""
    files = VaultFiles(root)
    records = dict(journal(root)["operations"])
    statuses = receipt_statuses(root, files)
    records.update(dict.fromkeys(statuses))  # Receipts supersede journal entries in place.
    check_statuses({key: r for key, r in records.items() if key not in statuses})
    deferred = []
    for key, record in records.items():
        if key in statuses:
            if statuses[key] != "deferred":
                continue
            record = receipt(files, key)
            check_statuses({key: record})
        if record["status"] == "deferred":
            deferred.append(record)
    return deferred


class OperationStore:
    def __init__(self, root, *, recover_running=False):
        # Accept the original aggregate journal too. Per-task files supersede its
        # entries, avoiding quadratic rewrites for large collections.
        self.directory = inside(root, RECEIPTS)
        self.data = journal(root)
        # Tasks this process planned or changed: a run reports only its own work.
        self.touched: set[str] = set()
        files = VaultFiles(root)
        for key in receipt_ids(files):
            self.records[key] = receipt(files, key)
        check_statuses(self.records)
        if recover_running:
            for key, r in self.records.items():
                if r["status"] == "running":
                    self.update(
                        key,
                        "pending",
                        reason="Previous process stopped before a durable completion receipt",
                    )

    @property
    def records(self):
        return self.data["operations"]

    def save(self, key):
        atomic(
            self.directory / (key + ".json"),
            json.dumps(self.records[key], ensure_ascii=False, sort_keys=True),
        )

    def plan(self, key, **details):
        self.touched.add(key)
        record = self.records.get(key)
        if record is None:
            record = {"id": key, "status": "pending", "created_at": now(), "attempts": 0, **details}
            self.records[key] = record
            self.save(key)
        return record

    def update(self, key, status, **details):
        if status not in STATUSES:
            raise VaultError("Invalid task transition")
        self.touched.add(key)
        record = self.records[key]
        record.setdefault("events", []).append(
            {
                "status": status,
                "at": now(),
                **{k: v for k, v in details.items() if k in {"reason", "error_type"}},
            }
        )
        record.update(status=status, updated_at=now(), **details)
        self.save(key)
        return record

    def defer_provider(self, provider, reason, retry_after=None, error_type="allowance_exhausted"):
        for key, r in self.records.items():
            if r.get("provider") == provider and r["status"] in {
                "pending",
                "running",
                "failed",
                "deferred",
            }:
                details = {"reason": reason, "error_type": error_type}
                if retry_after:
                    details["eligible_after"] = (
                        datetime.now(timezone.utc) + timedelta(seconds=retry_after)
                    ).isoformat()
                self.update(key, "deferred", **details)

    def eligible(self, record, *, retry=False):
        if retry:
            return True
        stamp = record.get("eligible_after")
        return not stamp or datetime.now(timezone.utc) >= datetime.fromisoformat(stamp)

    def summary(self):
        """Status counts of the tasks this run planned or changed.

        The journal keeps every receipt, including failures that a later run replaced
        with a different task (for example after the input changed), so counting the
        whole journal would report those old failures on every run.
        """
        return {
            status: sum(self.records[k]["status"] == status for k in self.touched)
            for status in sorted(STATUSES)
        }
