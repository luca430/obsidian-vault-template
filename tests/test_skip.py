"""Skipped literature: left out of synchronization, as if outside the collection."""

from __future__ import annotations

import pytest
import yaml
from conftest import write_pdf

from research_vault.config import Config
from research_vault.pipeline import Pipeline
from research_vault.project_settings import inspect_project, save_project
from research_vault.storage import VaultError
from research_vault.zotero import Zotero

PAPER = "Literature/Synthetic item — PAPER001.md"
OTHER = "Literature/Synthetic item — PAPER002.md"


def configure(root, **sections):
    data = yaml.safe_load((root / "config.yaml").read_text())
    data.update(sections)
    (root / "config.yaml").write_text(yaml.safe_dump(data))
    return Config.load(root)


@pytest.fixture
def two_papers(vault):
    root, sources, z, agent, _ = vault
    z.paper("PAPER001", [("PDF00001", write_pdf(sources / "one.pdf"), "main")])
    z.paper("PAPER002", [("PDF00002", write_pdf(sources / "two.pdf"), "main")])
    return root, z, agent


def removals(pipeline):
    return [r for r in pipeline.state()["proposals"].values() if r["kind"] == "removal"]


def test_skipped_parent_is_never_read_and_gets_no_note(two_papers):
    root, z, agent = two_papers
    pipeline = Pipeline(configure(root, literature={"skip": ["PAPER002"]}), z, agent)
    pipeline.sync()
    assert (root / PAPER).exists() and not (root / OTHER).exists()
    assert not [p for r, p in agent.calls if p.get("item_key") == "PAPER002"]
    state = pipeline.state()
    assert state["membership"] == ["PAPER001"] and "PAPER002" not in state["papers"]
    assert not removals(pipeline)


def test_skipping_a_processed_paper_asks_for_removal_and_unskipping_restores_it(two_papers):
    root, z, agent = two_papers
    Pipeline(Config.load(root), z, agent).sync()
    assert (root / OTHER).exists()

    pipeline = Pipeline(configure(root, literature={"skip": ["PAPER002"]}), z, agent)
    pipeline.sync()
    # Nothing is deleted without a reviewed decision.
    assert (root / OTHER).exists()
    [removal] = removals(pipeline)
    assert removal["payload"]["item_key"] == "PAPER002"
    assert removal["payload"]["reason"] == "Skipped in project setup"
    assert pipeline.state()["papers"]["PAPER002"]["disposition"] == "absent"

    pipeline = Pipeline(configure(root, literature={"skip": []}), z, agent)
    pipeline.sync()
    assert pipeline.state()["papers"]["PAPER002"]["disposition"] == "active"
    assert "PAPER002" in pipeline.state()["membership"]


def test_skip_wins_over_summary_only(two_papers):
    root, z, agent = two_papers
    config = configure(root, literature={"summary_only": ["PAPER002"], "skip": ["PAPER002"]})
    Pipeline(config, z, agent).sync()
    assert not (root / OTHER).exists()
    assert not [role for role, _ in agent.calls if role == "overview"]


@pytest.mark.parametrize("literature", [{"skip": "PAPER001"}, {"skip": ["paper.pdf"]}])
def test_skip_configuration_requires_parent_keys(vault, literature):
    with pytest.raises(VaultError, match="literature.skip"):
        configure(vault[0], literature=literature)


def test_project_settings_report_and_save_skipped_items(two_papers):
    root, z, agent = two_papers
    Pipeline(Config.load(root), z, agent).sync()
    path = root / "config.yaml"
    report = inspect_project(Config.load(root), list_collections=False)
    assert report["skip"] == []
    request = {k: report[k] for k in ("plan_token", "source_roots", "works", "skip")}
    before = path.read_bytes()
    save_project(Config.load(root), request)
    assert path.read_bytes() == before

    # A skipped analyzed paper needs no summary-only confirmation.
    request.update(skip=["PAPER002", "PAPER002"], summary_only=["PAPER002"])
    report = save_project(Config.load(root), request)
    assert "saved" not in report and report["skip"] == ["PAPER002"]
    assert Config.load(root).data["literature"] == {
        "summary_only": ["PAPER002"],
        "skip": ["PAPER002"],
    }
    request = {**request, "plan_token": report["plan_token"], "skip": ["paper.pdf"]}
    before = path.read_bytes()
    with pytest.raises(VaultError, match="parent item keys"):
        save_project(Config.load(root), request)
    assert path.read_bytes() == before


def test_zotero_snapshot_does_not_read_skipped_parents(vault, monkeypatch):
    config = configure(vault[0], literature={"skip": ["PAPER002"]})
    members = {key: {"key": key, "data": {"title": key}} for key in ("PAPER001", "PAPER002")}
    client = Zotero(config)
    read = []
    monkeypatch.setattr(client, "members", lambda: (members, {}))
    monkeypatch.setattr(client, "listing", lambda route: read.append(route) or [])
    assert set(client.snapshot()) == {"PAPER001"}
    assert read == ["items/PAPER001/children"]
