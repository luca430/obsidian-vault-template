"""Bulk reads check each folder once and keep the protection of per-path checks."""

from __future__ import annotations

import json
import os

import pytest
from test_reset import synced

from research_vault import operations, reset
from research_vault.notes import read_notes
from research_vault.operations import INDEX, OperationStore, deferred_operations
from research_vault.storage import VaultError, VaultFiles, read_json


def symlink(link, target):
    try:
        link.symlink_to(target)
    except OSError:
        pytest.skip("Symlink creation is not permitted on this host")


def test_listing_paths_match_per_path_checks(vault, tmp_path):
    root, *_ = vault
    (root / "Concepts/a.md").write_text("A")
    files = VaultFiles(root)
    assert files.path("Concepts/a.md") == root / "Concepts/a.md"
    assert files.path("Concepts/missing.md") is None
    assert files.path("Missing/folder.md") is None
    for unsafe in ("../escape.md", str(tmp_path / "absolute.md")):
        with pytest.raises(VaultError, match="Unsafe"):
            files.path(unsafe)
    (tmp_path / "elsewhere.md").write_text("Outside the vault")
    symlink(root / "Concepts/escape.md", tmp_path / "elsewhere.md")
    with pytest.raises(VaultError, match="Symlink"):
        VaultFiles(root).path("Concepts/escape.md")
    with pytest.raises(VaultError, match="Symlink"):
        read_notes(root)


def test_symlinked_folders_are_refused_or_not_entered(vault, tmp_path):
    root, *_ = vault
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "secret.md").write_text("Outside the vault")
    symlink(root / "Concepts/linked", outside)
    with pytest.raises(VaultError, match="Symlink"):
        VaultFiles(root).path("Concepts/linked/secret.md")
    assert read_notes(root) == {}  # Like rglob: a symlinked folder is not entered.


def test_glob_finds_what_rglob_finds(vault):
    root, *_ = vault
    for name in ("Concepts/b.md", "Concepts/.hidden.md", "Concepts/x/y/c.md", "Concepts/z.txt"):
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_text("Synthetic")
    (root / "Concepts/folder.md").mkdir()
    assert sorted(VaultFiles(root).glob("Concepts", "*.md")) == sorted(
        (root / "Concepts").rglob("*.md")
    )
    assert VaultFiles(root).glob("Missing", "*.md") == []


def test_read_json_defaults_only_when_absent(tmp_path):
    assert read_json(tmp_path / "missing.json", {"default": True}) == {"default": True}
    assert read_json(tmp_path / "missing/inside.json") is None
    (tmp_path / "folder.json").mkdir()
    with pytest.raises(VaultError, match="Invalid state"):
        read_json(tmp_path / "folder.json")
    (tmp_path / "bad.json").write_text("{")
    with pytest.raises(VaultError, match="Invalid state"):
        read_json(tmp_path / "bad.json")


def receipts(root, count=4):
    store = OperationStore(root)
    keys = [f"{index:064x}" for index in range(count)]
    for key in keys:
        store.plan(key, role="literature")
    store.update(keys[1], "deferred", reason="Synthetic allowance exhausted")
    return store, keys


def settle(root):
    """Give the receipt folder an old modification time, as after a finished run."""
    directory = root / ".pipeline/operations"
    old = directory.stat().st_mtime_ns - 60_000_000_000
    os.utime(directory, ns=(old, old))


def expected(root):
    return [r for r in OperationStore(root).records.values() if r["status"] == "deferred"]


def test_deferred_operations_match_the_full_journal(vault):
    root, *_ = vault
    assert deferred_operations(root) == []
    store, keys = receipts(root)
    # A legacy journal entry superseded by its receipt, and one without a receipt.
    (root / ".pipeline/operations.json").write_text(
        json.dumps(
            {
                "schema": 1,
                "operations": {
                    keys[2]: {"id": keys[2], "status": "deferred"},
                    "f" * 64: {"id": "f" * 64, "status": "deferred"},
                },
            }
        )
    )
    assert deferred_operations(root) == expected(root)
    # Journal entries keep their place; receipts replace them there.
    assert [r["id"] for r in deferred_operations(root)] == ["f" * 64, keys[1]]


def test_status_index_is_written_only_for_settled_receipts(vault):
    root, *_ = vault
    receipts(root)
    deferred_operations(root)
    assert not (root / INDEX).exists()  # Just changed: a write could share its time.
    settle(root)
    deferred_operations(root)
    index = json.loads((root / INDEX).read_text())
    assert index["directory_mtime_ns"] == (root / ".pipeline/operations").stat().st_mtime_ns
    assert sorted(index["statuses"].values()).count("deferred") == 1


def test_status_index_opens_only_deferred_receipts(vault, monkeypatch):
    root, *_ = vault
    _, keys = receipts(root)
    settle(root)
    deferred_operations(root)
    full = expected(root)
    opened = []
    original = operations.receipt
    monkeypatch.setattr(
        operations, "receipt", lambda files, key: opened.append(key) or original(files, key)
    )
    assert deferred_operations(root) == full
    assert opened == [keys[1]]


def test_status_index_follows_every_receipt_change(vault):
    root, *_ = vault
    store, keys = receipts(root)
    settle(root)
    deferred_operations(root)
    store.update(keys[3], "deferred", reason="Synthetic allowance exhausted")
    assert deferred_operations(root) == expected(root)
    assert len(expected(root)) == 2
    settle(root)
    deferred_operations(root)
    (root / f".pipeline/operations/{keys[1]}.json").unlink()
    assert deferred_operations(root) == expected(root)
    assert [r["id"] for r in deferred_operations(root)] == [keys[3]]


def test_damaged_status_index_is_rebuilt(vault):
    root, *_ = vault
    receipts(root)
    settle(root)
    for damaged in ("{", json.dumps({"schema": 1, "statuses": []}), json.dumps([])):
        (root / INDEX).write_text(damaged)
        assert deferred_operations(root) == expected(root)


def test_invalid_receipts_are_still_refused(vault):
    root, *_ = vault
    _, keys = receipts(root)
    settle(root)
    deferred_operations(root)
    (root / f".pipeline/operations/{keys[0]}.json").write_text(json.dumps({"id": "other"}))
    settle(root)  # Even an edit in place that keeps the folder time is caught on rebuild.
    (root / INDEX).unlink()
    with pytest.raises(VaultError, match="Invalid task receipt"):
        deferred_operations(root)


def test_status_index_never_changes_a_reset_preview(vault):
    root, pipeline = synced(vault)
    preview = reset.plan(pipeline)
    settle(root)
    pipeline.status()
    assert (root / INDEX).exists()
    assert reset.plan(pipeline)["plan_token"] == preview["plan_token"]
    reset.execute(pipeline, preview["plan_token"])
    assert not (root / INDEX).exists()
