"""Maintenance reviews notes the user can see, never private registry annotations."""

from __future__ import annotations

from test_pipeline import add_paper, proposals

FIRST = "Literature/Synthetic item — PAPER001.md"
SECOND = "Literature/Synthetic item — PAPER002.md"
QUOTE = "Synthetic scientific evidence."


def extract_concepts(agent):
    original = agent.run

    def run(role, payload):
        if role == "concepts":
            agent.calls.append((role, payload))
            return {
                "concepts": [
                    {
                        "title": "Scoped mechanism",
                        "definition": "A provisional mechanistic definition.",
                        "evidence": [{"note": name, "quote": QUOTE}],
                    }
                    for name, text in payload["notes"].items()
                    if QUOTE in text
                ]
            }
        return original(role, payload)

    agent.run = run


def test_maintenance_never_receives_registry_annotations(vault):
    _, _, _, agent, pipeline = vault
    add_paper(vault)
    extract_concepts(agent)
    assert pipeline.sync()["complete"]
    payloads = {role: payload for role, payload in agent.calls if role != "concepts"}
    assert payloads["linking"]["concept_candidates"]
    assert "concept_candidates" not in payloads["maintenance"]


def revision(note, reason, *quoted):
    return {
        "note": note,
        "reason": reason,
        "suggestion": "Compare the two scopes before merging.",
        "evidence": [{"note": name, "quote": QUOTE} for name in quoted],
    }


def test_duplicate_reports_need_two_supplied_notes(vault):
    _, _, _, agent, pipeline = vault
    add_paper(vault)
    add_paper(vault, "PAPER002")
    original = agent.run
    supplied = []

    def run(role, payload):
        if role != "maintenance":
            return original(role, payload)
        agent.calls.append((role, payload))
        if not {FIRST, SECOND} <= payload["notes"].keys():
            return {"revisions": []}
        supplied.append(payload)
        return {
            "revisions": [
                # Only one visible note: the duplication is not reviewable.
                revision(FIRST, "duplicate: candidates repeat one notion.", FIRST),
                # The revised note is not among the quoted duplicates.
                revision(FIRST, "duplicate: the other note repeats itself.", SECOND),
                # Two supplied notes covering the same notion.
                revision(SECOND, "duplicate: both notes define one mechanism.", FIRST, SECOND),
                # Other categories keep their single-note evidence.
                revision(FIRST, "coverage: figures were not interpreted.", FIRST),
            ]
        }

    agent.run = run
    assert pipeline.sync()["complete"]
    assert supplied, "the synthetic notes must be retrieved together"
    reasons = sorted(
        r["payload"]["reason"]
        for r in proposals(pipeline, "revision").values()
        if r["payload"]["reason"].startswith(("duplicate:", "coverage:"))
    )
    assert reasons == [
        "coverage: figures were not interpreted.",
        "duplicate: both notes define one mechanism.",
    ]
