"""Orphan advisories only for notes that linking considered and left unconnected."""

from __future__ import annotations

from conftest import link
from test_pipeline import add_paper, proposals

LITERATURE = "Literature/Synthetic item — PAPER001.md"
PERSONAL = "My Notes/idea.md"


def orphan_reviews(pipeline, *, active=True):
    return {
        r["payload"]["note"]: r
        for r in proposals(pipeline, "revision").values()
        if r["payload"]["reason"] == "Orphaned note"
        and (not active or not (r.get("resolution") or r.get("archived_at")))
    }


def test_note_with_pending_links_is_not_reported_as_orphan(vault):
    _, _, _, agent, pipeline = vault
    add_paper(vault)
    agent.links = [link()]
    assert pipeline.sync()["complete"]
    assert proposals(pipeline, "link")
    assert LITERATURE not in orphan_reviews(pipeline)


def test_considered_note_without_proposals_is_reported(vault):
    _, _, _, _, pipeline = vault
    add_paper(vault)
    assert pipeline.sync()["complete"]
    assert LITERATURE in orphan_reviews(pipeline)


def test_orphan_review_closes_once_the_note_is_linked(vault):
    root, _, _, _, pipeline = vault
    add_paper(vault)
    (root / PERSONAL).write_text("Synthetic scientific evidence. A personal hypothesis.\n")
    assert pipeline.sync()["complete"]
    pid = next(
        p
        for p, r in proposals(pipeline, "revision").items()
        if r["payload"] == {**r["payload"], "note": PERSONAL, "reason": "Orphaned note"}
    )
    (root / PERSONAL).write_text(
        "Synthetic scientific evidence. A personal hypothesis.\n\n"
        "[[Literature/Synthetic item — PAPER001]]\n"
    )
    assert pipeline.sync()["complete"]
    record = pipeline.state()["proposals"][pid]
    assert record["resolution"]["code"] == "no_longer_orphaned"
    assert record["path"].startswith(".pipeline/review_history/resolved/")
    assert not (root / record["original_path"]).exists()
    archived = (root / record["path"]).read_text(encoding="utf-8")
    assert "resolved: no_longer_orphaned" in archived
    assert not orphan_reviews(pipeline)


def test_agent_orphan_reports_are_dropped(vault):
    _, _, _, agent, pipeline = vault
    add_paper(vault)
    original = agent.run

    def run(role, payload):
        if role != "maintenance":
            return original(role, payload)
        agent.calls.append((role, payload))
        return {
            "revisions": [
                {
                    "note": LITERATURE,
                    "reason": reason,
                    "suggestion": "Consider a relationship.",
                    "evidence": [{"note": LITERATURE, "quote": "Synthetic scientific evidence."}],
                }
                for reason in ("orphan: nothing links here.", "coverage: figures unread.")
            ]
        }

    agent.run = run
    assert pipeline.sync()["complete"]
    reasons = {r["payload"]["reason"] for r in proposals(pipeline, "revision").values()}
    assert "coverage: figures unread." in reasons
    assert "orphan: nothing links here." not in reasons
