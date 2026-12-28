"""Start over: preview, verified backup, and removal of only what synchronization produced."""

from __future__ import annotations

import os
import zipfile

import pytest
from conftest import add_paper, approve, git_init

from research_vault import reset
from research_vault.cli import main
from research_vault.storage import VaultError

LITERATURE = "Literature/First.md"
CONCEPT = "Concepts/stochastic work.md"
LEAD = "Concepts/Unexplored.md"
PERSONAL = "My Notes/idea.md"


def synced(vault):
    """A vault with paper notes, a concept, a lead and a personal note."""
    root, _, _, agent, pipeline = vault
    for n, title in enumerate(("First", "Second", "Third"), 1):
        add_paper(vault, n, title)
        agent.ideas[title] = [(f"{title} uses work.", ["stochastic work"], True)]
    (root / PERSONAL).write_text("A personal hypothesis.\n")
    (root / LEAD).write_text("---\nkind: concept\nstatus: lead\n---\n# Unexplored\n")
    pipeline.sync()
    approve(pipeline)
    assert (root / CONCEPT).exists()
    git_init(root)
    return root, pipeline


def test_preview_changes_nothing_and_lists_what_would_go(vault):
    root, pipeline = synced(vault)
    before = sorted(p for p in root.rglob("*") if p.is_file())
    preview = reset.plan(pipeline)
    assert sorted(p for p in root.rglob("*") if p.is_file()) == before
    assert {LITERATURE, CONCEPT} < set(preview["generated_notes"])
    assert LEAD not in preview["generated_notes"]
    assert preview["pipeline_files"]
    assert preview["notes_with_your_additions"] == []
    kept = reset.plan(pipeline, keep_cache=True)
    assert kept["pipeline_files"] < preview["pipeline_files"]
    assert kept["plan_token"] != preview["plan_token"]


def test_reset_removes_sync_output_after_a_verified_backup(vault):
    root, pipeline = synced(vault)
    note = root / LITERATURE
    note.write_text(
        note.read_text(encoding="utf-8").replace("Write here.", "My own remark."), encoding="utf-8"
    )
    personal = (root / PERSONAL).read_bytes()
    home = root / "Home.md"
    home.write_text(home.read_text(encoding="utf-8") + "\nMY PROJECT PLAN\n", encoding="utf-8")
    assert "- Papers: 3" in home.read_text(encoding="utf-8")
    preview = reset.plan(pipeline)
    assert preview["notes_with_your_additions"] == [LITERATURE]
    with pytest.raises(VaultError, match="preview the reset again"):
        reset.execute(pipeline, "0" * 64)
    result = reset.execute(pipeline, preview["plan_token"])
    assert result["deleted"] == preview["files"]
    assert not note.exists() and not (root / CONCEPT).exists()
    assert (root / LEAD).exists()
    assert not (root / ".pipeline/state.json").exists()
    assert not (root / ".pipeline/cache").exists()
    # Kept: personal notes, configuration, instructions, logs and the backup itself.
    assert (root / PERSONAL).read_bytes() == personal
    assert (root / "config.yaml").exists() and (root / "agents/linking.md").exists()
    assert (root / ".pipeline/logs/events.jsonl").exists()
    with zipfile.ZipFile(root / result["backup"]) as archive:
        assert "My own remark." in archive.read(LITERATURE).decode("utf-8")
        assert "- Papers: 3" in archive.read("Home.md").decode("utf-8")
    # The dashboard describes the emptied vault; the user's part of Home.md stays.
    text = home.read_text(encoding="utf-8")
    assert "**Status:** Not started" in text and "- Papers: 0" in text
    assert "MY PROJECT PLAN" in text
    # A fresh state: the next sync starts over.
    assert pipeline.reviews() == {"reviews": []}
    assert pipeline.status()["status"] == "not_started"
    assert len(pipeline.sync()["read"]) == 3


def test_reset_can_keep_cached_agent_outputs(vault):
    root, pipeline = synced(vault)
    agent = vault[3]
    preview = reset.plan(pipeline, keep_cache=True)
    reset.execute(pipeline, preview["plan_token"], keep_cache=True)
    assert (root / ".pipeline/cache").exists()
    calls = len(agent.calls)
    pipeline.sync()
    approve(pipeline)
    assert (root / LITERATURE).exists()
    assert not [r for r, _ in agent.calls[calls:] if r == "literature"]  # Reused, not paid again.


def test_reset_refuses_a_dirty_tracked_tree_and_reports_through_the_cli(vault, capsys):
    root, pipeline = synced(vault)
    (root / "AGENTS.md").write_text("Changed.\n")
    preview = reset.plan(pipeline)
    with pytest.raises(VaultError, match="Commit or stash"):
        reset.execute(pipeline, preview["plan_token"])
    assert (root / LITERATURE).exists()
    assert main(["--vault", str(root), "reset"]) == 0
    assert '"plan_token"' in capsys.readouterr().out


def test_an_edit_after_the_preview_refuses_the_reset_and_backup_reports_progress(vault):
    root, pipeline = synced(vault)
    note = root / LITERATURE
    preview = reset.plan(pipeline)
    # Same size, new content: the modification time still reveals the edit.
    text = note.read_text(encoding="utf-8")
    note.write_text(text.replace("Write here.", "Write HERE."), encoding="utf-8")
    info = note.stat()
    os.utime(note, ns=(info.st_atime_ns, info.st_mtime_ns + 1_000_000))
    with pytest.raises(VaultError, match="preview the reset again"):
        reset.execute(pipeline, preview["plan_token"])
    assert note.exists()
    events = []
    pipeline.on_progress = events.append
    preview = reset.plan(pipeline)
    result = reset.execute(pipeline, preview["plan_token"])
    stages = [event["stage"] for event in events]
    assert {"Backing up", "Verifying the backup", "Deleting"} <= set(stages)
    last = [e for e in events if e["stage"] == "Verifying the backup"][-1]
    # Every removed file, plus Home.md whose generated status is cleared.
    backed_up = result["deleted"] + 1
    assert last["reason"] == f"{backed_up} of {backed_up} files"
