"""One update from documents to reviews, and what each decision writes into the notes."""

from __future__ import annotations

import json

import pytest
from conftest import add_paper, approve, configure

from research_vault.entries import properties
from research_vault.inference_errors import AllowanceExhausted
from research_vault.pipeline import Pipeline
from research_vault.storage import VaultError

BALANCE = "The energy balance holds for each realization."
FIRST = "Literature/First.md"
SECOND = "Literature/Second.md"
THIRD = "Literature/Third.md"


def note(root, name):
    return (root / name).read_text(encoding="utf-8")


def reviews(pipeline, kind=None):
    return [r for r in pipeline.reviews()["reviews"] if kind in (None, r["kind"])]


def two_linked_papers(vault):
    """Second applies an idea of First."""
    agent = vault[3]
    add_paper(vault, 1, "First", 1998)
    add_paper(vault, 2, "Second", 2005)
    agent.ideas = {
        "First": [(BALANCE, ["energy balance"], True), ("A detail of First.", [], False)],
        "Second": [("Second uses the balance.", ["energy balance"], True)],
    }
    agent.links = [("Second uses", "energy balance holds", "applies")]


def three_papers(vault):
    agent = vault[3]
    for n, title in enumerate(("First", "Second", "Third"), 1):
        add_paper(vault, n, title, 1990 + n)
        agent.ideas[title] = [(f"{title} uses work.", ["stochastic work"], True)]


# --- reading and papers -------------------------------------------------------------


def test_an_update_writes_no_note_until_the_review_is_approved(vault):
    root, *_, pipeline = vault
    two_linked_papers(vault)
    report = pipeline.sync()
    assert report["status"] == "completed_reviews_pending" and report["complete"]
    assert report["new_reviews"] == {"paper": 2, "links": 0, "concept": 0}
    assert not list((root / "Literature").glob("*.md"))

    approve(pipeline)
    first = note(root, FIRST)
    assert properties(first) == {
        "id": "zotero:PAPER001",
        "generated": True,
        "kind": "literature",
        "aliases": ["Author1 1998"],
        "authors": ["Author1"],
        "year": 1998,
        "zotero": "zotero://select/library/items/PAPER001",
        "status": "in-progress",
        "investigations": [],
        "topics": ["Synthetic topic"],
    }
    assert "**Gist:** Gist of First." in first and "What remains open?" in first
    reference = "([p. 1](zotero://open-pdf/library/items/PDF00001?page=1))"
    assert f"- {BALANCE} {reference} ^i1" in first
    # An idea outside the core is kept for later connections, not shown.
    assert "A detail of First" not in first
    # The link is part of the bullet that explains it, and points at the exact idea.
    assert (
        "- Second uses the balance. → *applies* [[Literature/First#^i1|Author1 1998]] "
        "([p. 1](zotero://open-pdf/library/items/PDF00002?page=1)) ^i1"
    ) in note(root, SECOND)
    assert pipeline.status()["status"] == "up_to_date"
    assert "- Papers: 2" in note(root, "Home.md")


def test_an_unchanged_vault_asks_no_agent(vault):
    *_, agent, pipeline = vault
    two_linked_papers(vault)
    pipeline.sync()
    approve(pipeline)
    pipeline.sync()
    calls = len(agent.calls)
    report = pipeline.sync()
    assert len(agent.calls) == calls
    assert report["message"] == "Nothing new since the last update."


def test_only_chosen_papers_are_read(vault):
    root, _, z, agent, _ = vault
    for n, title in enumerate(("First", "Second", "Third"), 1):
        add_paper(vault, n, title)
    config = configure(root, literature={"full": ["PAPER001"], "summary_only": ["PAPER002"]})
    pipeline = Pipeline(config, z, agent)
    report = pipeline.sync()
    assert report["read"] == ["Author1 2000", "Author2 2000"]
    assert [r for r in agent.roles() if r in ("literature", "overview")] == [
        "literature",
        "overview",
    ]
    overview = next(r for r in reviews(pipeline) if r["title"] == "Second")
    assert overview["coverage"].startswith("Overview from the opening page 1 of 1")


def test_a_draft_no_longer_chosen_is_withdrawn_but_a_note_stays(vault):
    root, _, z, agent, pipeline = vault
    add_paper(vault, 1, "First")
    pipeline.sync()
    approve(pipeline)
    add_paper(vault, 2, "Second")
    pipeline.sync()
    pipeline = Pipeline(configure(root, literature={"full": []}), z, agent)
    pipeline.sync()
    assert reviews(pipeline) == [] and (root / FIRST).exists()
    # Choosing it again brings the draft back without paying for it twice.
    calls = agent.roles().count("literature")
    pipeline = Pipeline(configure(root, literature={"full": ["PAPER002"]}), z, agent)
    pipeline.sync()
    assert [r["title"] for r in reviews(pipeline)] == ["Second"]
    assert agent.roles().count("literature") == calls


def test_edits_and_unticked_items_of_the_review_are_respected(vault):
    root, *_, pipeline = vault
    two_linked_papers(vault)
    (root / "Questions/What is heat.md").write_text("---\nkind: question\n---\n# What is heat?\n")
    pipeline.sync()
    first, second = reviews(pipeline)
    pipeline.decide(
        {
            "decisions": [
                {
                    "id": first["id"],
                    "decision": "approved",
                    "gist": "My gist.",
                    "idea_texts": {"i1": "My wording."},
                    "questions": [],
                    "central_questions": ["Questions/What is heat.md"],
                    "topics": ["Mine"],
                },
                {"id": second["id"], "decision": "approved", "links": []},
            ]
        }
    )
    text = note(root, FIRST)
    assert "**Gist:** My gist." in text and "- My wording. (" in text
    assert "Open questions" not in text
    meta = properties(text)
    assert meta["investigations"] == ["[[Questions/What is heat]]"] and meta["topics"] == ["Mine"]
    assert "[[Literature/First" not in note(root, SECOND)
    # The refused link is not asked again, even after a new reading of the paper.
    pipeline.sync(reread=["zotero:PAPER002"])
    [again] = reviews(pipeline, "paper")
    assert again["links"] == []


def test_a_link_waits_for_the_other_note_and_is_dropped_with_it(vault):
    root, *_, pipeline = vault
    two_linked_papers(vault)
    pipeline.sync()
    first, second = reviews(pipeline)
    pipeline.decide({"decisions": [{"id": second["id"], "decision": "approved"}]})
    assert second["links"][0]["target"]["waiting"]
    assert "[[" not in note(root, SECOND).split("managed:start")[1]
    assert pipeline.status()["counts"]["waiting_links"] == 1
    pipeline.decide({"decisions": [{"id": first["id"], "decision": "approved"}]})
    assert "→ *applies* [[Literature/First#^i1|" in note(root, SECOND)


def test_a_link_to_a_rejected_draft_is_never_written(vault):
    root, *_, pipeline = vault
    two_linked_papers(vault)
    pipeline.sync()
    first, second = reviews(pipeline)
    pipeline.decide(
        {
            "decisions": [
                {"id": first["id"], "decision": "rejected"},
                {"id": second["id"], "decision": "approved"},
            ]
        }
    )
    assert not (root / FIRST).exists()
    assert "→" not in note(root, SECOND)
    assert pipeline.status()["counts"]["waiting_links"] == 0
    assert "literature" not in vault[3].roles(len(vault[3].calls))
    pipeline.sync()
    assert reviews(pipeline, "paper") == []


def test_an_idea_outside_the_core_is_shown_when_it_connects(vault):
    root, *_, agent, pipeline = vault
    two_linked_papers(vault)
    agent.links = [("Second uses", "A detail of First", "supports")]
    pipeline.sync()
    approve(pipeline)
    assert "- A detail of First." not in note(root, FIRST).split("Your additions")[1]
    # First did not show the idea, so the link goes to the note itself, never to a block
    # that does not exist.
    assert "*supports* [[Literature/First|Author1 1998]]" in note(root, SECOND)


def test_an_idea_outside_the_core_can_be_kept_without_its_link(vault):
    root, *_, agent, pipeline = vault
    two_linked_papers(vault)
    agent.ideas["Second"].append(("A detail of Second.", [], False))
    agent.links = [("A detail of Second", "energy balance holds", "supports")]
    pipeline.sync()
    _, review = reviews(pipeline)
    extra = [idea for idea in review["ideas"] if not idea["core"]]
    assert extra and review["links"]
    keep = [idea["id"] for idea in review["ideas"]]
    decision = {"id": review["id"], "decision": "approved", "ideas": keep, "links": []}
    pipeline.decide({"decisions": [decision]})
    assert f"- {extra[0]['text']}" in note(root, SECOND)
    assert "*supports*" not in note(root, SECOND)


# --- the user's edits ---------------------------------------------------------------


def test_the_users_edits_survive_later_links(vault):
    root, *_, agent, pipeline = vault
    add_paper(vault, 1, "First", 1998)
    agent.ideas = {
        "First": [(BALANCE, ["energy balance"], True), ("Another idea.", [], True)],
        "Second": [("Second uses the balance.", ["energy balance"], True)],
    }
    pipeline.sync()
    approve(pipeline)
    path = root / FIRST
    text = path.read_text(encoding="utf-8")
    edited = text.replace(BALANCE, "I rewrote this.").replace("Write here.", "My remark.")
    path.write_text(edited, encoding="utf-8")
    add_paper(vault, 2, "Second", 2005)
    agent.links = [("Second uses", "energy balance holds", "applies")]
    pipeline.sync()
    approve(pipeline)
    assert note(root, FIRST) == edited


def test_a_renamed_note_is_followed_and_a_deleted_one_is_not_recreated(vault):
    root, *_, agent, pipeline = vault
    two_linked_papers(vault)
    pipeline.sync()
    first, second = reviews(pipeline)
    pipeline.decide({"decisions": [{"id": first["id"], "decision": "approved"}]})
    (root / FIRST).rename(root / "Literature/My name.md")
    pipeline.decide({"decisions": [{"id": second["id"], "decision": "approved"}]})
    assert "[[Literature/My name#^i1|" in note(root, SECOND)
    (root / "Literature/My name.md").unlink()
    pipeline.sync()
    assert reviews(pipeline) == [] and not (root / FIRST).exists()


def test_a_changed_source_is_reported_and_reread_only_on_request(vault):
    root, *_, agent, pipeline = vault
    two_linked_papers(vault)
    pipeline.sync()
    approve(pipeline)
    before = note(root, SECOND)
    add_paper(vault, 2, "Second", 2005, text="A new version of the evidence.")
    report = pipeline.sync()
    assert [c["id"] for c in report["source_changed"]] == ["zotero:PAPER002"]
    assert reviews(pipeline) == [] and note(root, SECOND) == before

    agent.ideas["Second"] = [("Second uses the balance again.", ["energy balance"], True)]
    pipeline.sync(reread=["zotero:PAPER002"])
    [draft] = reviews(pipeline)
    assert draft["replaces"] and note(root, SECOND) == before
    pipeline.decide({"decisions": [{"id": draft["id"], "decision": "rejected"}]})
    assert note(root, SECOND) == before
    assert pipeline.sync()["source_changed"]

    pipeline.sync(reread=["zotero:PAPER002"])
    approve(pipeline)
    text = note(root, SECOND)
    assert "Second uses the balance again. → *applies*" in text and "Write here." in text
    assert pipeline.sync()["source_changed"] == []


# --- concepts -----------------------------------------------------------------------


def test_three_works_make_a_concept_and_two_do_not(vault):
    root, *_, agent, pipeline = vault
    add_paper(vault, 1, "First")
    add_paper(vault, 2, "Second")
    three = {t: [(f"{t} uses work.", ["stochastic work"], True)] for t in ("First", "Second")}
    agent.ideas = {**three, "Third": [("Third uses work.", ["work along a trajectory"], True)]}
    agent.synonyms = {"work along a trajectory": "stochastic work"}
    pipeline.sync()
    assert reviews(pipeline, "concept") == []
    add_paper(vault, 3, "Third")
    pipeline.sync()
    [concept] = reviews(pipeline, "concept")
    assert concept["title"] == "stochastic work" and len(concept["uses"]) == 3
    assert len(concept["waiting_for"]) == 3
    with pytest.raises(VaultError, match="Decide these drafts before"):
        pipeline.decide({"decisions": [{"id": concept["id"], "decision": "approved"}]})
    approve(pipeline)  # Papers and concept together: papers are applied first.
    text = note(root, "Concepts/stochastic work.md")
    assert properties(text)["kind"] == "concept"
    sections = [line[3:] for line in text.splitlines() if line.startswith("## ")]
    assert sections == [
        "Definition",
        "Fundamental equations",
        "Relevant literature",
        "Your additions",
    ]
    assert "- stochastic work is defined here. ([[Literature/First#^i1|Author1 2000]]; " in text
    assert "- [[Literature/Third#^i1|Author3 2000]]: Uses it." in text
    assert "→ *applies* [[Concepts/stochastic work|stochastic work]]" in note(root, THIRD)


def test_the_users_chapters_count_as_one_work(vault):
    root, source, z, agent, _ = vault
    works = []
    for n in (1, 2, 3):
        (source / f"c{n}.tex").write_text(f"\\section{{Part {n}}}\nChapter {n} uses work.")
        works.append(
            {
                "id": f"c{n}",
                "title": f"Chapter {n}",
                "document_type": "thesis",
                "status": "draft",
                "source_type": "latex",
                "source_path": str(source / f"c{n}.tex"),
            }
        )
        agent.ideas[f"Chapter {n}"] = [(f"Chapter {n} uses work.", ["stochastic work"], True)]
    (root / "works.yaml").write_text(json.dumps({"works": works}))
    pipeline = Pipeline(configure(root), z, agent)
    pipeline.sync()
    assert len(reviews(pipeline, "paper")) == 3 and reviews(pipeline, "concept") == []
    approve(pipeline)
    # A LaTeX source is cited by file and section.
    assert "- Chapter 1 uses work. (c1.tex, Part 1) ^i1" in note(root, "My Work/Chapter 1.md")


def test_a_new_paper_extends_the_right_section_and_keeps_edits(vault):
    root, *_, agent, pipeline = vault
    three_papers(vault)
    pipeline.sync()
    approve(pipeline)
    path = root / "Concepts/stochastic work.md"
    path.write_text(
        note(root, "Concepts/stochastic work.md").replace("is defined here", "is MY definition"),
        encoding="utf-8",
    )
    add_paper(vault, 4, "Fourth", 1999)
    agent.ideas["Fourth"] = [("Fourth uses work.", ["stochastic work"], True)]
    pipeline.sync()
    [update] = reviews(pipeline, "concept")
    assert update["mode"] == "update"
    assert (
        "is MY definition" in next(p for r, p in agent.calls[::-1] if r == "concepts")["existing"]
    )
    approve(pipeline)
    text = path.read_text(encoding="utf-8")
    definition = text.split("## Definition")[1].split("## Fundamental")[0]
    assert "is MY definition" in definition and "[[Literature/Fourth#^i1|" in definition
    assert text.count("[[Literature/Fourth#^i1|Author4 1999]]: Uses it.") == 1


def test_a_rejected_concept_is_not_proposed_again(vault):
    root, *_, agent, pipeline = vault
    three_papers(vault)
    pipeline.sync()
    decisions = [
        {"id": r["id"], "decision": "rejected" if r["kind"] == "concept" else "approved"}
        for r in reviews(pipeline)
    ]
    pipeline.decide({"decisions": decisions})
    add_paper(vault, 4, "Fourth")
    agent.ideas["Fourth"] = [("Fourth uses work.", ["stochastic work"], True)]
    pipeline.sync()
    assert reviews(pipeline, "concept") == []


def test_a_lead_develops_into_a_concept_and_keeps_its_text(vault):
    root, *_, agent, pipeline = vault
    lead = root / "Concepts/Trajectory work.md"
    lead.write_text(
        "---\nkind: concept\nstatus: lead\n---\n# Trajectory work\n\nFound in a talk.\n",
        encoding="utf-8",
    )
    add_paper(vault, 1, "First")
    agent.ideas = {"First": [("First uses work.", ["stochastic work"], True)]}
    # The documents call it something else.
    agent.synonyms = {"stochastic work": "Trajectory work"}
    pipeline.sync()
    [concept] = reviews(pipeline, "concept")
    assert concept["mode"] == "lead" and "Found in a talk." in lead.read_text()
    approve(pipeline)
    text = lead.read_text(encoding="utf-8")
    assert properties(text)["status"] == "in-progress"
    assert "## Definition" in text
    assert "Found in a talk." in text.split("## Your additions")[1]
    assert "[[Concepts/Trajectory work|Trajectory work]]" in note(root, FIRST)


def test_a_lead_written_after_the_papers_takes_over_their_notion(vault):
    root, *_, agent, pipeline = vault
    add_paper(vault, 1, "First")
    agent.ideas = {"First": [("First uses work.", ["stochastic work"], True)]}
    pipeline.sync()
    approve(pipeline)
    (root / "Concepts/Trajectory work.md").write_text(
        "---\nkind: concept\nstatus: lead\n---\n# Trajectory work\n", encoding="utf-8"
    )
    agent.synonyms = {"Trajectory work": "stochastic work"}
    pipeline.sync()
    [concept] = reviews(pipeline, "concept")
    assert concept["title"] == "Trajectory work" and concept["uses"][0]["from"] == "Author1 2000"


# --- personal notes -----------------------------------------------------------------


def test_links_of_a_personal_note_are_appended_and_its_text_is_untouched(vault):
    root, *_, agent, pipeline = vault
    add_paper(vault, 1, "First")
    agent.ideas = {
        "First": [(BALANCE, [], True)],
        "Thought": [("My hypothesis extends the balance.", [], True)],
    }
    agent.links = [("My hypothesis", "energy balance holds", "generalizes")]
    mine = root / "My Notes/Thought.md"
    original = "# Thought\n\n" + "My hypothesis extends the balance.\n" * 10
    mine.write_text(original, encoding="utf-8")
    pipeline.sync()
    [links] = reviews(pipeline, "links")
    assert links["title"] == "Thought"
    approve(pipeline)
    text = mine.read_text(encoding="utf-8")
    assert text.startswith(original.rstrip("\n"))
    added = "- *generalizes* [[Literature/First#^i1|Author1 2000]]: Because generalizes."
    assert text.removeprefix(original.rstrip("\n")).split("\n") == [
        "",
        "",
        "## Connections",
        "",
        added,
        "",
    ]
    # The tool's own addition is not a change of the note.
    calls = len(agent.calls)
    pipeline.sync()
    assert len(agent.calls) == calls


# --- failures -----------------------------------------------------------------------


def test_an_interrupted_update_continues_where_it_stopped(vault):
    *_, agent, pipeline = vault
    three_papers(vault)

    def stop(role, payload):
        if role == "literature" and payload["metadata"]["title"] == "Third":
            raise AllowanceExhausted("No allowance left")

    agent.callback = stop
    report = pipeline.sync()
    assert (
        report["status"] == "incomplete_resumable" and "allowance" in report["resume_instructions"]
    )
    assert report["read"] == ["Author1 1991", "Author2 1992"]
    agent.callback = None
    report = pipeline.sync(retry=True)
    assert report["complete"] and report["read"] == ["Author3 1993"]
    assert agent.roles().count("literature") == 4
    assert len(reviews(pipeline, "paper")) == 3


def test_a_paper_without_pdf_is_reported_and_blocks_nothing(vault):
    *_, z, _, pipeline = vault
    add_paper(vault, 1, "First")
    z.paper("PAPER002", [], title="No file")
    report = pipeline.sync()
    assert report["complete"] and report["read"] == ["Author1 2000"]
    assert [p["error"] for p in report["problems"]] == ["no PDF is attached to this item in Zotero"]


def test_failed_link_search_still_leaves_a_reviewable_note(vault):
    root, *_, agent, pipeline = vault
    two_linked_papers(vault)
    agent.fail_role = "linking"
    report = pipeline.sync()
    assert not report["complete"] and len(reviews(pipeline, "paper")) == 2
    approve(pipeline)
    agent.fail_role = None
    pipeline.sync()
    [found] = reviews(pipeline, "links")
    assert found["title"] == "Second"
    approve(pipeline)
    assert "→ *applies* [[Literature/First#^i1|" in note(root, SECOND)


def test_a_batch_is_applied_entirely_or_not_at_all(vault):
    root, *_, pipeline = vault
    two_linked_papers(vault)
    pipeline.sync()
    first, second = reviews(pipeline)
    with pytest.raises(VaultError, match="keep at least one idea"):
        pipeline.decide(
            {
                "decisions": [
                    {"id": first["id"], "decision": "approved"},
                    {"id": second["id"], "decision": "approved", "ideas": [], "links": []},
                ]
            }
        )
    assert not (root / FIRST).exists() and len(reviews(pipeline)) == 2


def test_a_dry_run_changes_nothing(vault):
    root, *_, agent, pipeline = vault
    two_linked_papers(vault)
    before = {p: p.read_bytes() for p in root.rglob("*") if p.is_file()}
    plan = pipeline.sync(dry_run=True)
    assert [d["label"] for d in plan["to_read"]] == ["Author1 1998", "Author2 2005"]
    assert agent.calls == [] and before == {
        p: p.read_bytes() for p in root.rglob("*") if p.is_file()
    }
