"""Concept candidate groups: an agent comparison settles the card; the user can keep
concepts separate directly, without an agent."""

from __future__ import annotations

import pytest
from conftest import link
from test_pipeline import add_paper, proposals

from research_vault import review_actions
from research_vault.storage import VaultError

KEEP_SEPARATE = {
    "operation": "keep-separate",
    "canonical": None,
    "explanation": "Different experimental scopes.",
    "distinctions": "Conditions A and B must stay distinct.",
    "evidence": [
        {
            "note": "Literature/Synthetic item — PAPER001.md",
            "quote": "Synthetic scientific evidence.",
        }
    ],
    "links": [],
}


def similar_pair(vault):
    """Two proposed concepts with similar names: one candidate group of two members."""
    root, _, _, agent, pipeline = vault
    add_paper(vault)
    agent.links = [link(), link(target="Concepts/other-mechanism.md")]
    pipeline.sync()
    groups = [g for g in pipeline.review_status()["concept_candidates"] if len(g["members"]) == 2]
    assert len(groups) == 1
    return groups[0]


def answering(agent, suggestion):
    original = agent.run

    def run(role, payload):
        if role != "consolidation":
            return original(role, payload)
        agent.calls.append((role, payload))
        return {"consolidations": [suggestion]}

    agent.run = run


def pair_groups(report):
    return [g for g in report["concept_candidates"] if len(g["members"]) == 2]


def test_compared_group_is_not_offered_again_beside_its_suggestion(vault):
    _, _, _, agent, pipeline = vault
    group = similar_pair(vault)
    answering(agent, KEEP_SEPARATE)
    result = review_actions.batch(pipeline, {"consolidations": [{"id": group["id"]}]})
    assert result["results"][0]["ok"]
    (pid,) = proposals(pipeline, "consolidation")
    # The pending suggestion now carries the question; the card is not repeated.
    assert not pair_groups(result["readiness"])
    result = review_actions.batch(pipeline, {"choices": [{"id": pid, "action": "approve"}]})
    assert not pair_groups(result["readiness"])
    assert result["preview"]["selected_ids"] == [pid]
    pipeline.apply(proposal_ids=[pid], plan_token=result["preview"]["plan_token"])
    assert not pair_groups(pipeline.review_status())


def test_rejected_suggestion_offers_the_group_again(vault):
    _, _, _, agent, pipeline = vault
    group = similar_pair(vault)
    answering(agent, KEEP_SEPARATE)
    review_actions.batch(pipeline, {"consolidations": [{"id": group["id"]}]})
    (pid,) = proposals(pipeline, "consolidation")
    result = review_actions.batch(pipeline, {"choices": [{"id": pid, "action": "reject"}]})
    assert [g["id"] for g in pair_groups(result["readiness"])] == [group["id"]]


def test_user_keeps_concepts_separate_without_an_agent(vault):
    root, _, _, agent, pipeline = vault
    group = similar_pair(vault)
    links = list(proposals(pipeline, "link"))
    for pid in links:
        review_actions.decide(pipeline, pid, "approved")
    # The undecided group holds both approved links.
    assert not pipeline.review_status()["ready_ids"]
    calls = len(agent.calls)
    result = review_actions.batch(
        pipeline, {"consolidations": [{"id": group["id"], "separate": True}]}
    )
    assert result["results"][0]["ok"] and result["results"][0]["action"] == "keep-separate"
    assert len(agent.calls) == calls
    assert not pair_groups(result["readiness"])
    assert sorted(result["readiness"]["ready_ids"]) == sorted(links)
    decisions = pipeline.state()["concept_decisions"]
    (decision,) = decisions.values()
    assert decision["decided_by"] == "user" and decision["decision"] == "keep-separate"
    assert {m["path"] for m in decision["members"]} == {
        "Concepts/mechanism.md",
        "Concepts/other-mechanism.md",
    }
    # Creating the concept notes keeps the decision: the group is not offered again.
    for pid in links:
        pipeline.apply(proposal_ids=[pid])
    assert (root / "Concepts/mechanism.md").exists()
    assert not pair_groups(pipeline.review_status())


def test_one_concept_path_cannot_be_kept_separate(vault):
    _, _, _, agent, pipeline = vault
    add_paper(vault)
    first, second = link(), link()
    second["target_concept"]["body"] = "A second description of the same mechanism."
    agent.links = [first, second]
    pipeline.sync()
    (one_path,) = pipeline.review_status()["concept_candidates"]
    result = review_actions.batch(
        pipeline, {"consolidations": [{"id": one_path["id"], "separate": True}]}
    )
    assert "share one concept path" in result["results"][0]["error"]


def test_keep_separate_waits_for_a_pending_suggestion(vault):
    _, _, _, agent, pipeline = vault
    group = similar_pair(vault)
    answering(agent, KEEP_SEPARATE)
    review_actions.batch(pipeline, {"consolidations": [{"id": group["id"]}]})
    (pid,) = proposals(pipeline, "consolidation")
    result = review_actions.batch(
        pipeline, {"consolidations": [{"id": group["id"], "separate": True}]}
    )
    assert "awaits your decision" in result["results"][0]["error"]
    # Rejecting the suggestion and keeping separate can go in one request.
    result = review_actions.batch(
        pipeline,
        {
            "choices": [{"id": pid, "action": "reject"}],
            "consolidations": [{"id": group["id"], "separate": True}],
        },
    )
    assert all(r["ok"] for r in result["results"])
    assert not pair_groups(result["readiness"])


def test_request_cannot_both_merge_and_keep_separate(vault):
    _, _, _, _, pipeline = vault
    with pytest.raises(VaultError, match="Invalid concept group choice"):
        review_actions.batch(
            pipeline, {"consolidations": [{"id": "a" * 24, "merge": True, "separate": True}]}
        )
