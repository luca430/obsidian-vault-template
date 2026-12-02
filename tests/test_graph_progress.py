"""Conceptual reasoning progress is recorded per note and per focus fragment.

An interrupted or partly failed graph phase must resume only unfinished work, even
after reviews are applied in between; it must never re-reason the whole vault.
"""

from __future__ import annotations

from conftest import decide, link

from research_vault.inference_errors import AllowanceExhausted
from research_vault.notes import read_notes
from research_vault.pipeline import Pipeline

GRAPH_ROLES = {"linking", "synthesis", "maintenance"}
NOTES = {
    "My Notes/a.md": "Synthetic scientific evidence. Entropy production in a driven harmonic trap.",
    "My Notes/b.md": "Entropy production bounds for relaxation toward an invariant law.",
    "My Notes/c.md": "Fluctuation response of an observable under entropy production.",
}


def write_notes(root, notes=NOTES):
    for name, text in notes.items():
        (root / name).write_text(text, encoding="utf-8")


def graph_calls(agent, since=0):
    return [(role, p) for role, p in agent.calls[since:] if role in GRAPH_ROLES]


def focus_notes(agent, since=0):
    return {p["focus_fragment"]["note"] for _, p in graph_calls(agent, since)}


def test_interrupted_reasoning_resumes_only_unfinished_notes_after_apply(vault):
    root, _, z, agent, pipeline = vault
    write_notes(root)
    agent.links = [link("My Notes/a.md")]
    exhausted = False

    def limit(role, payload):
        nonlocal exhausted
        if role in GRAPH_ROLES and payload["focus_fragment"]["note"] == "My Notes/c.md":
            exhausted = True
            raise AllowanceExhausted("codex: usage allowance exhausted")

    agent.callback = limit
    first = pipeline.sync()
    assert exhausted and not first["complete"]
    assert first["status"] == "incomplete_resumable"
    state = pipeline.state()
    assert set(state["graph_notes"]) == {"My Notes/a.md", "My Notes/b.md"}
    assert state["graph_recipe"]

    # Approving a link that creates a concept must not re-open finished notes. The
    # reviewed concept is indexed without new extraction and only queued for linking:
    # its definition was reviewed with the link, its relationships were not.
    pid = next(p for p, r in state["proposals"].items() if r["kind"] == "link")
    decide(root, state, pid)
    pipeline.apply()
    assert (root / "Concepts/mechanism.md").exists()
    assert "Concepts/mechanism.md" not in pipeline.state()["graph_notes"]
    assert "Concepts/mechanism.md" in pipeline.state()["link_focus"]

    agent.callback = None
    before = len(agent.calls)
    resumed = Pipeline(pipeline.config, z, agent).sync()
    assert resumed["complete"]
    assert focus_notes(agent, before) == {"My Notes/c.md", "Concepts/mechanism.md"}
    concept_roles = {
        role
        for role, p in graph_calls(agent, before)
        if p["focus_fragment"]["note"] == "Concepts/mechanism.md"
    }
    assert concept_roles == {"linking"}
    assert not pipeline.state()["link_focus"]

    before = len(agent.calls)
    assert Pipeline(pipeline.config, z, agent).sync()["complete"]
    assert not graph_calls(agent, before)


def test_invalid_reply_fails_only_its_job_and_retries_only_that_job(vault):
    root, _, z, agent, pipeline = vault
    write_notes(root)
    original = agent.run

    def run(role, payload):
        result = original(role, payload)
        if role == "linking" and payload["focus_fragment"]["note"] == "My Notes/b.md":
            candidate = link("My Notes/b.md")
            candidate["evidence"][0]["note"] = "Literature/ABSENT01.md"
            return {"links": [candidate]}
        return result

    agent.run = run
    report = pipeline.sync()
    assert not report["complete"]
    assert report["status"] == "incomplete_resumable"
    assert "My Notes/b.md" in report["graph_error"]
    assert "invalid or absent" in report["graph_error"]
    state = pipeline.state()
    # Other notes, and the other roles for the failing note, completed normally.
    assert set(state["graph_notes"]) == {"My Notes/a.md", "My Notes/c.md"}
    assert state["graph_failures"]["My Notes/b.md"]["attempts"] == 1
    assert not [r for r in state["proposals"].values() if r["kind"] == "link"]

    agent.run = original
    before = len(agent.calls)
    resumed = Pipeline(pipeline.config, z, agent).sync()
    assert resumed["complete"]
    assert [(role, p["focus_fragment"]["note"]) for role, p in graph_calls(agent, before)] == [
        ("linking", "My Notes/b.md")
    ]
    assert not pipeline.state()["graph_failures"]


def test_repeated_failures_stop_without_blocking_new_notes_until_retry(vault):
    root, _, z, agent, pipeline = vault
    write_notes(root)
    original = agent.run

    def run(role, payload):
        result = original(role, payload)
        if role == "synthesis" and payload["focus_fragment"]["note"] == "My Notes/b.md":
            return {"revisions": [{"note": "My Notes/outside.md"}]}  # schema-invalid
        return result

    agent.run = run
    limit = pipeline.graph_retry_limit()
    for attempt in range(1, limit + 1):
        before = len(agent.calls)
        report = Pipeline(pipeline.config, z, agent).sync()
        assert "My Notes/b.md" in focus_notes(agent, before)
        assert pipeline.state()["graph_failures"]["My Notes/b.md"]["attempts"] == attempt
    assert report["status"] == "failed"
    assert "Retry Failed Work" in report["graph_error"]

    # Exhausted notes cost nothing on later syncs and do not block new notes.
    before = len(agent.calls)
    report = Pipeline(pipeline.config, z, agent).sync()
    assert not graph_calls(agent, before)
    assert report["status"] == "failed"
    (root / "My Notes/d.md").write_text("Entropy production of a new protocol.", encoding="utf-8")
    before = len(agent.calls)
    Pipeline(pipeline.config, z, agent).sync()
    assert focus_notes(agent, before) == {"My Notes/d.md"}
    assert "My Notes/d.md" in pipeline.state()["graph_notes"]

    agent.run = original
    before = len(agent.calls)
    retried = Pipeline(pipeline.config, z, agent).sync(retry=True)
    assert retried["complete"]
    assert focus_notes(agent, before) == {"My Notes/b.md"}


def test_finished_fragments_are_reused_when_only_neighbors_change(vault):
    root, _, z, agent, pipeline = vault
    write_notes(root, {"My Notes/a.md": NOTES["My Notes/a.md"]})
    exhausted = False

    def limit(role, payload):
        nonlocal exhausted
        if role == "synthesis" and not exhausted:
            exhausted = True
            raise AllowanceExhausted("codex: usage allowance exhausted")

    agent.callback = limit
    assert not pipeline.sync()["complete"]
    agent.callback = None
    # A new neighbor changes the retrieved context of the unfinished focus fragment.
    write_notes(root, {"My Notes/d.md": "Entropy production in a driven harmonic trap model."})
    before = len(agent.calls)
    assert Pipeline(pipeline.config, z, agent).sync()["complete"]
    recent = graph_calls(agent, before)
    roles_for_a = sorted(
        role for role, p in recent if p["focus_fragment"]["note"] == "My Notes/a.md"
    )
    assert roles_for_a == ["maintenance", "synthesis"]
    assert any(
        "My Notes/d.md" in p["notes"]
        for role, p in recent
        if p["focus_fragment"]["note"] == "My Notes/a.md"
    )


def test_dry_run_estimate_counts_only_unfinished_notes(vault):
    root, _, z, agent, pipeline = vault
    write_notes(root)
    pipeline.sync()
    (root / "My Notes/b.md").write_text("Entropy production bounds, revised.", encoding="utf-8")
    plan = Pipeline(pipeline.config, z, agent).sync(dry_run=True)
    assert plan["estimated_graph_operations"] == 3


def test_later_batches_reuse_a_pending_concept_instead_of_a_near_duplicate(vault):
    root, _, _, agent, pipeline = vault
    notes = {
        "My Notes/a.md": "Synthetic scientific evidence. Entropy production mechanism.",
        "My Notes/b.md": "Synthetic scientific evidence. Entropy production mechanism again.",
    }
    write_notes(root, notes)
    original = agent.run
    seen = {}

    def run(role, payload):
        if role != "linking":
            return original(role, payload)
        agent.calls.append((role, payload))
        focus = payload["focus_fragment"]["note"]
        seen[focus] = payload.get("proposed_concepts", [])
        proposed = link(focus)
        if any(c["path"] == "Concepts/mechanism.md" for c in seen[focus]):
            # Reuse by exact path; the pending definition is attached by Python.
            proposed["target_concept"] = None
        return {"links": [proposed]}

    agent.run = run
    assert pipeline.sync()["complete"]
    assert seen["My Notes/a.md"] == []
    assert seen["My Notes/b.md"] == [
        {
            "path": "Concepts/mechanism.md",
            "title": "Mechanism",
            "definition": "A scoped scientific mechanism grounded in source evidence.",
            "proposed_relationships": [{"source": "My Notes/a.md", "relationship": "mechanism"}],
        }
    ]
    state = pipeline.state()
    links = {p: r for p, r in state["proposals"].items() if r["kind"] == "link"}
    assert {r["payload"]["source"] for r in links.values()} == set(notes)
    assert len({str(r["payload"]["target_concept"]) for r in links.values()}) == 1
    assert not [
        item
        for item in pipeline.review_status()["items"]
        if item.get("state") == "possible-duplicate"
    ]

    # A rejected concept proposal is no longer offered for reuse.
    first = next(p for p, r in links.items() if r["payload"]["source"] == "My Notes/a.md")
    decide(root, state, first, "rejected")
    remaining = pipeline.pending_concepts(state["proposals"], read_notes(root))
    assert [c["path"] for c in remaining] == ["Concepts/mechanism.md"]  # b still proposes it
    for pid in links:
        decide(root, state, pid, "rejected")
    assert pipeline.pending_concepts(state["proposals"], read_notes(root)) == []

    # Both approved: one concept note is created and both sources link to it.
    for pid in links:
        decide(root, state, pid, "approved")
    pipeline.apply()
    assert (root / "Concepts/mechanism.md").exists()
    for name in notes:
        assert "Concepts/mechanism" in (root / name).read_text(encoding="utf-8")


def test_concepts_recorded_as_reasoned_but_never_linked_are_linked_once(vault):
    """Vaults that marked approved concepts as reasoned at creation get one linking
    pass for each concept never taken as a linking focus, and nothing more."""
    import json

    root, _, z, agent, pipeline = vault
    write_notes(root)
    agent.links = [link(source="My Notes/a.md")]
    pipeline.sync()
    state = pipeline.state()
    pid = next(p for p, r in state["proposals"].items() if r["kind"] == "link")
    decide(root, state, pid)
    pipeline.apply()

    # The earlier state: the concept recorded as reasoned, no queue, no policy marker.
    path = root / ".pipeline/state.json"
    state = json.loads(path.read_text(encoding="utf-8"))
    state["graph_notes"].update(state.pop("link_focus"))
    state.pop("concept_link_policy")
    path.write_text(json.dumps(state), encoding="utf-8")

    before = len(agent.calls)
    assert Pipeline(pipeline.config, z, agent).sync()["complete"]
    assert {(r, p["focus_fragment"]["note"]) for r, p in graph_calls(agent, before)} == {
        ("linking", "Concepts/mechanism.md")
    }

    # Once linked, the upgrade finds nothing left to queue.
    state = json.loads(path.read_text(encoding="utf-8"))
    state.pop("concept_link_policy")
    path.write_text(json.dumps(state), encoding="utf-8")
    before = len(agent.calls)
    assert Pipeline(pipeline.config, z, agent).sync()["complete"]
    assert not graph_calls(agent, before)


def test_new_concept_links_only_to_existing_notes(vault):
    """A just-approved concept is related to existing notes; links from it to concepts
    that do not exist are discarded, so approving its links creates no new notes."""
    root, _, z, agent, pipeline = vault
    write_notes(root)
    agent.links = [link(source="My Notes/a.md")]
    pipeline.sync()
    state = pipeline.state()
    decide(root, state, next(p for p, r in state["proposals"].items() if r["kind"] == "link"))
    pipeline.apply()

    concept = "Concepts/mechanism.md"
    quote = "A scoped scientific mechanism grounded in source evidence."
    existing = {
        **link(source=concept, target="My Notes/a.md"),
        "relationship": "application",
        "target_concept": None,
        "evidence": [
            {"note": concept, "quote": quote},
            {"note": "My Notes/a.md", "quote": "Entropy production in a driven harmonic trap."},
        ],
    }
    new = {
        **link(source=concept, target="Concepts/brand new.md"),
        "evidence": [{"note": concept, "quote": quote}],
    }
    agent.links = [existing, new]
    before = len(agent.calls)
    Pipeline(pipeline.config, z, agent).sync()
    jobs = [p for r, p in graph_calls(agent, before) if p["focus_fragment"]["note"] == concept]
    assert jobs and all(p["existing_targets_only"] and "proposed_concepts" not in p for p in jobs)
    targets = {
        r["payload"]["target"]
        for r in pipeline.state()["proposals"].values()
        if r["kind"] == "link" and r["payload"]["source"] == concept
    }
    assert targets == {"My Notes/a.md"}
