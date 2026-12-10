"""Review window actions: decisions, revisions marked done, drafted edits, requested merges."""

from __future__ import annotations

from copy import deepcopy

import pytest
from conftest import link
from test_pipeline import add_paper, proposals

from research_vault import review_actions
from research_vault.agents import SCHEMAS
from research_vault.config import RECOMMENDED, ROLES
from research_vault.storage import VaultError, frontmatter

LITERATURE = "Literature/Synthetic item — PAPER001.md"
PERSONAL = "My Notes/idea.md"
PASSAGE = "Text extraction only; figures were not interpreted."


def with_revisions(vault):
    """A synced vault with one revision on a generated note and one on a personal note."""
    root, _, _, agent, pipeline = vault
    add_paper(vault)
    (root / PERSONAL).write_text("Synthetic scientific evidence. A personal hypothesis.\n")
    original = agent.run

    def run(role, payload):
        if role != "synthesis":
            return original(role, payload)
        agent.calls.append((role, payload))
        return {
            "revisions": [
                {
                    "note": name,
                    "reason": "coverage: the statement needs a qualification.",
                    "suggestion": "State that figures were not interpreted.",
                    "evidence": [{"note": name, "quote": "Synthetic scientific evidence."}],
                }
                for name in (LITERATURE, PERSONAL)
                if name in payload["notes"]
            ]
        }

    agent.run = run
    pipeline.sync()
    revisions = {r["payload"]["note"]: p for p, r in proposals(pipeline, "revision").items()}
    assert set(revisions) == {LITERATURE, PERSONAL}
    return revisions


def items(pipeline):
    return {i["id"]: i for i in pipeline.review_status()["items"]}


def test_editing_is_a_configurable_role_with_recommended_defaults():
    assert "editing" in ROLES and "editing" in SCHEMAS
    assert RECOMMENDED["claude"]["editing"]["model"] == "claude-sonnet-5-5"
    assert RECOMMENDED["codex"]["editing"]["model"] == "gpt-6.2-sol"


def test_decisions_are_set_from_the_window_and_rejections_are_archived(vault):
    root, _, _, agent, pipeline = vault
    add_paper(vault)
    agent.links = [link(), link(target="Concepts/other.md")]
    pipeline.sync()
    first, second = proposals(pipeline, "link")
    summary = items(pipeline)[first]["summary"]
    assert summary["relationship"] == "mechanism" and summary["new_concept"]["title"]
    review_actions.decide(pipeline, first, "approved")
    record = pipeline.state()["proposals"][first]
    assert frontmatter((root / record["path"]).read_text())[0]["status"] == "approved"
    assert not record["applied"]  # Approval is still applied separately, with a preview.
    review_actions.decide(pipeline, second, "rejected")
    assert pipeline.state()["proposals"][second]["path"].startswith(".pipeline/review_history/")
    with pytest.raises(VaultError, match="no longer active"):
        review_actions.decide(pipeline, second, "approved")
    with pytest.raises(VaultError):
        review_actions.decide(pipeline, first, "done")


def test_done_records_a_revision_without_touching_its_note(vault):
    root = vault[0]
    pipeline = vault[4]
    revisions = with_revisions(vault)
    summary = items(pipeline)[revisions[PERSONAL]]["summary"]
    assert summary["editable"] is False and summary["suggestion"]
    assert items(pipeline)[revisions[LITERATURE]]["summary"]["editable"] is True
    before = (root / PERSONAL).read_bytes()
    assert review_actions.done(pipeline, revisions[PERSONAL])["status"] == "done"
    record = pipeline.state()["proposals"][revisions[PERSONAL]]
    assert record["applied"] and record["path"].startswith(".pipeline/review_history/approved/")
    assert (root / PERSONAL).read_bytes() == before
    assert revisions[PERSONAL] not in items(pipeline)


def test_edit_drafts_apply_only_to_generated_sections_after_review(vault):
    root, _, _, agent, pipeline = vault
    revisions = with_revisions(vault)
    with pytest.raises(VaultError, match="not a generated note"):
        review_actions.draft_edit(pipeline, revisions[PERSONAL])
    original = agent.run
    edits = [{"original": PASSAGE, "replacement": "Figures were not interpreted."}]

    def run(role, payload):
        if role != "editing":
            return original(role, payload)
        agent.calls.append((role, deepcopy(payload)))
        assert (
            PASSAGE in payload["managed_text"] and "Your additions" not in payload["managed_text"]
        )
        return {"edits": edits, "explanation": "Shortened the coverage statement."}

    agent.run = run
    target = root / LITERATURE
    pid = revisions[LITERATURE]
    before = target.read_text(encoding="utf-8")
    draft = review_actions.draft_edit(pipeline, pid)
    assert target.read_text(encoding="utf-8") == before  # A draft writes nothing.
    assert "+Figures were not interpreted." in draft["diff"] and draft["persistence"]
    with pytest.raises(VaultError, match="draft changed"):
        review_actions.apply_edit(pipeline, pid, "0" * 64)
    review_actions.apply_edit(pipeline, pid, draft["plan_token"])
    after = target.read_text(encoding="utf-8")
    assert after == before.replace(PASSAGE, "Figures were not interpreted.")
    record = pipeline.state()["proposals"][pid]
    assert record["applied"] and record["revision_outcome"] == "edited"


def test_edit_draft_is_refused_when_unsafe_or_stale(vault):
    root, _, _, agent, pipeline = vault
    revisions = with_revisions(vault)
    pid = revisions[LITERATURE]
    original = agent.run
    reply = {"edits": [{"original": "## Your additions", "replacement": "x"}], "explanation": "e"}

    def run(role, payload):
        if role != "editing":
            return original(role, payload)
        return deepcopy(reply)

    agent.run = run
    with pytest.raises(VaultError, match="exactly once"):
        review_actions.draft_edit(pipeline, pid)  # Outside the generated section.
    reply["edits"] = [{"original": PASSAGE, "replacement": "Changed."}]
    draft = review_actions.draft_edit(pipeline, pid, again=True)
    target = root / LITERATURE
    target.write_text(target.read_text(encoding="utf-8") + "\nMy own addition.\n")
    with pytest.raises(VaultError, match="changed after the draft"):
        review_actions.apply_edit(pipeline, pid, draft["plan_token"])


def test_requested_merge_refuses_another_operation(vault):
    root, _, _, agent, pipeline = vault
    add_paper(vault)
    first, second = link(), link()
    second["target_concept"]["body"] = "A second description of the same mechanism."
    agent.links = [first, second]
    pipeline.sync()
    group = next(iter(pipeline.review_status()["concept_candidates"]))
    original = agent.run
    seen = []

    def run(role, payload):
        if role != "consolidation":
            return original(role, payload)
        seen.append(payload.get("requested_operation"))
        return {
            "consolidations": [
                {
                    "operation": "keep-separate",
                    "canonical": None,
                    "explanation": "They differ.",
                    "distinctions": "Scope differs.",
                    "evidence": [
                        {"note": first["source"], "quote": "Synthetic scientific evidence."}
                    ],
                    "links": [],
                }
            ]
        }

    agent.run = run
    with pytest.raises(VaultError, match="requested merge"):
        pipeline.suggest_consolidation(group["id"], merge=True)
    assert seen == ["merge"]
    assert not proposals(pipeline, "consolidation")


def drafting(agent, edits):
    original = agent.run

    def run(role, payload):
        if role != "editing":
            return original(role, payload)
        agent.calls.append((role, deepcopy(payload)))
        return {"edits": deepcopy(edits), "explanation": "Shortened the coverage statement."}

    agent.run = run


@pytest.mark.parametrize("kept", [True, False])
def test_applied_edit_is_not_reasoned_again_on_the_next_sync(vault, monkeypatch, kept):
    """Applying reviewed revisions alone must not make the next sync propose new reviews
    about the reviewed wording. The control shows the edit would otherwise be re-reasoned."""
    root, _, _, agent, pipeline = vault
    revisions = with_revisions(vault)
    if not kept:
        monkeypatch.setattr(review_actions, "keep_reasoned", lambda *args: None)
    drafting(agent, [{"original": PASSAGE, "replacement": "Figures were not interpreted."}])
    pid = revisions[LITERATURE]
    draft = review_actions.draft_edit(pipeline, pid)
    review_actions.apply_edit(pipeline, pid, draft["plan_token"])
    assert PASSAGE not in (root / LITERATURE).read_text(encoding="utf-8")
    calls = len(agent.calls)
    report = pipeline.sync()
    reasoned = [
        role
        for role, payload in agent.calls[calls:]
        if role in {"linking", "synthesis", "maintenance"} and LITERATURE in payload["notes"]
    ]
    assert bool(reasoned) is not kept
    if kept:
        # The concept index still follows the edited text, without proposing anything.
        assert report["status"] in {"completed_reviews_pending", "up_to_date"}
        assert report["new_proposals"] == 0


def test_batch_applies_window_choices_in_one_run(vault):
    root, _, _, agent, pipeline = vault
    revisions = with_revisions(vault)
    drafting(agent, [{"original": PASSAGE, "replacement": "Figures were not interpreted."}])
    target = root / LITERATURE
    before = target.read_text(encoding="utf-8")
    calls = len(agent.calls)

    # Drafting is a choice too; the draft appears in the returned window contents.
    result = review_actions.batch(
        pipeline, {"choices": [{"id": revisions[LITERATURE], "action": "draft"}]}
    )
    assert [r["ok"] for r in result["results"]] == [True]
    assert len(agent.calls) == calls + 1
    assert target.read_text(encoding="utf-8") == before
    summary = {i["id"]: i for i in result["readiness"]["items"]}[revisions[LITERATURE]]["summary"]
    draft = summary["draft"]
    assert draft["edits"][0]["replacement"] == "Figures were not interpreted."

    # The user changes the new passage and marks the personal-note revision done.
    result = review_actions.batch(
        pipeline,
        {
            "choices": [
                {
                    "id": revisions[LITERATURE],
                    "action": "rewrite",
                    "token": draft["token"],
                    "replacements": ["Figures and tables were not interpreted."],
                },
                {"id": revisions[PERSONAL], "action": "done"},
            ]
        },
    )
    assert all(r["ok"] for r in result["results"]) and result["preview"] is None
    assert target.read_text(encoding="utf-8") == before.replace(
        PASSAGE, "Figures and tables were not interpreted."
    )
    records = pipeline.state()["proposals"]
    assert records[revisions[LITERATURE]]["revision_outcome"] == "edited"
    assert records[revisions[PERSONAL]]["revision_outcome"] == "done"
    remaining = {i["id"] for i in result["readiness"]["items"]}
    assert not remaining & set(revisions.values())


def test_batch_reports_failed_choices_and_keeps_the_others(vault):
    root, _, _, agent, pipeline = vault
    revisions = with_revisions(vault)
    drafting(agent, [{"original": PASSAGE, "replacement": "Changed."}])
    review_actions.batch(pipeline, {"choices": [{"id": revisions[LITERATURE], "action": "draft"}]})
    token = {i["id"]: i for i in pipeline.review_status()["items"]}[revisions[LITERATURE]][
        "summary"
    ]["draft"]["token"]
    choice = {"id": revisions[LITERATURE], "action": "rewrite", "token": token}
    linked = review_actions.batch(
        pipeline,
        {
            "choices": [
                {**choice, "replacements": ["See [note](Concepts/x.md)."]},
                {"id": revisions[PERSONAL], "action": "dismiss"},
            ]
        },
    )
    assert [r["ok"] for r in linked["results"]] == [False, True]
    assert "links" in linked["results"][0]["error"]
    target = root / LITERATURE
    target.write_text(target.read_text(encoding="utf-8") + "\nMy own addition.\n")
    stale = review_actions.batch(pipeline, {"choices": [{**choice, "replacements": ["x"]}]})
    assert not stale["results"][0]["ok"] and "changed after" in stale["results"][0]["error"]
    summary = {i["id"]: i for i in stale["readiness"]["items"]}[revisions[LITERATURE]]["summary"]
    assert summary["draft"] is None and summary["draft_stale"]
    with pytest.raises(VaultError, match="Invalid review choice"):
        review_actions.batch(pipeline, {"choices": [{"id": "x", "action": "approve"}]})


def test_batch_approvals_return_their_preview(vault):
    root, _, _, agent, pipeline = vault
    add_paper(vault)
    agent.links = [link(), link(target="Concepts/other.md")]
    pipeline.sync()
    first, second = proposals(pipeline, "link")
    result = review_actions.batch(
        pipeline,
        {"choices": [{"id": first, "action": "approve"}, {"id": second, "action": "reject"}]},
    )
    assert result["preview"]["selected_ids"] == [first] and result["preview"]["can_apply"]
    assert not (root / "Concepts/mechanism.md").exists()  # Nothing applied before the preview.
    pipeline.apply(proposal_ids=[first], plan_token=result["preview"]["plan_token"])
    assert (root / "Concepts/mechanism.md").exists()


def test_passages_are_located_by_line_across_wrapping_and_ligatures():
    text = "---\nid: x\n---\n# Title\n\nThe ﬁrst result holds\nunder the stated assumption.\n\nThe first result holds.\n"
    assert review_actions.passage_lines(text, "The first result holds under the stated") == [[6, 7]]
    assert review_actions.passage_lines(text, "The first result holds") == [[6, 6], [9, 9]]
    assert review_actions.passage_lines(text, "Absent passage.") == []
    assert review_actions.passage_lines(text, "   ") == []


def test_revision_locations_point_to_quotes_and_broken_links():
    notes = {
        "Concepts/a.md": "# A\n\nA definition.\n\nSee [[Missing note]] for more.\n",
        "Concepts/b.md": "# B\n\nAnother definition.\n",
    }
    broken = {
        "note": "Concepts/a.md",
        "reason": "Broken or ambiguous link: Missing note",
        "evidence": [],
    }
    assert review_actions.revision_locations(broken, notes) == [
        {"note": "Concepts/a.md", "quote": "Missing note", "lines": [[5, 5]]}
    ]
    duplicate = {
        "note": "Concepts/a.md",
        "reason": "duplicate: same notion.",
        "evidence": [
            {"note": "Concepts/b.md", "quote": "Another definition."},
            {"note": "Concepts/a.md", "quote": "A definition."},
            {"note": "Concepts/a.md", "quote": "Text that was since removed."},
        ],
    }
    # The revised note comes first; a passage no longer present has no lines.
    assert [
        (n["note"], n["lines"]) for n in review_actions.revision_locations(duplicate, notes)
    ] == [
        ("Concepts/a.md", [[3, 3]]),
        ("Concepts/a.md", []),
        ("Concepts/b.md", [[3, 3]]),
    ]


def test_the_window_shows_the_current_lines_of_a_revision(vault):
    root, pipeline = vault[0], vault[4]
    with_revisions(vault)
    coverage = {
        r["payload"]["note"]: p
        for p, r in proposals(pipeline, "revision").items()
        if r["payload"]["reason"].startswith("coverage:")
    }

    def location(note):
        [found] = items(pipeline)[coverage[note]]["summary"]["locations"]
        return found

    assert location(PERSONAL) == {
        "note": PERSONAL,
        "quote": "Synthetic scientific evidence.",
        "lines": [[1, 1]],
    }
    # Lines are found on every load, so they follow the user's edits.
    (root / PERSONAL).write_text(
        "New first line.\n\nSynthetic scientific evidence. A personal hypothesis.\n"
    )
    assert location(PERSONAL)["lines"] == [[3, 3]]
    first, last = location(LITERATURE)["lines"][0]
    lines = (root / LITERATURE).read_text(encoding="utf-8").splitlines()
    assert "Synthetic scientific evidence." in "\n".join(lines[first - 1 : last])
