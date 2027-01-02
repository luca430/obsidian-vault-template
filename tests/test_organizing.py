"""Fields, topics and the main question: suggested by an agent, decided by the user."""

from __future__ import annotations

import json

import pytest
from conftest import add_paper, approve, configure, git_init

from research_vault import reset
from research_vault.cli import main
from research_vault.config import Config
from research_vault.entries import properties
from research_vault.pipeline import Pipeline
from research_vault.project_settings import inspect_project, save_project
from research_vault.storage import VaultError

FIRST, SECOND = "Literature/First.md", "Literature/Second.md"
WORK = "Concepts/stochastic work.md"


def shelf_note(root, name, text=""):
    (root / name).write_text(f"---\nkind: x\n---\n# {name.split('/')[1][:-3]}\n\n{text}\n")


def meta(root, name):
    found = properties((root / name).read_text(encoding="utf-8"))
    return found.get("field"), found.get("topics")


def asked(agent):
    return [payload for role, payload in agent.calls if role == "organizing"]


def review(pipeline, title):
    return next(r for r in pipeline.reviews()["reviews"] if r["title"] == title)


def papers(vault, *titles, notion=()):
    for n, title in enumerate(titles, 1):
        add_paper(vault, n, title, 1990 + n)
        vault[3].ideas[title] = [(f"{title} uses work.", list(notion), True)]


def test_all_new_drafts_are_placed_in_one_request_and_nothing_is_written_before_approval(vault):
    root, *_, agent, pipeline = vault
    shelf_note(root, "Fields/Thermodynamics.md", "Energy and heat. Not statistics.")
    papers(vault, "First", "Second", "Third", notion=["stochastic work"])
    agent.places = {
        "First": ("Thermodynamics", ["Entropy"]),
        "Second": ("Geometry", ["Entropy", "First law"]),
        "stochastic work": ("Thermodynamics", ["First law"]),
    }
    report = pipeline.sync()
    [payload] = asked(agent)
    assert report["complete"] and len(payload["entries"]) == 4  # Three papers and the concept.
    assert payload["fields"] == [
        {"id": "F1", "name": "Thermodynamics", "about": "Energy and heat. Not statistics."}
    ]
    assert "main_question" not in payload
    first = review(pipeline, "First")
    assert (first["field"], first["topics"]) == ("Fields/Thermodynamics.md", ["Entropy"])
    assert first["choices"]["topics"] == [
        {"value": "Entropy", "title": "Entropy", "about": "About Entropy.", "new": True}
    ]
    assert not list((root / "Topics").glob("*.md"))

    approve(pipeline)
    # A topic that two drafts propose becomes one note, which belongs to the user.
    assert sorted(p.name for p in (root / "Topics").glob("*.md")) == [
        "Entropy.md",
        "First law.md",
        "Synthetic topic.md",
    ]
    text = (root / "Topics/Entropy.md").read_text()
    assert text == "---\nkind: topic\n---\n# Entropy\n\nAbout Entropy.\n"
    assert meta(root, FIRST) == ("[[Fields/Thermodynamics]]", ["[[Topics/Entropy]]"])
    assert meta(root, SECOND) == (
        "[[Fields/Geometry]]",
        ["[[Topics/Entropy]]", "[[Topics/First law]]"],
    )
    assert meta(root, WORK) == ("[[Fields/Thermodynamics]]", ["[[Topics/First law]]"])
    calls = len(agent.calls)
    assert pipeline.sync()["complete"] and len(agent.calls) == calls


def test_the_user_chooses_differently_and_only_among_what_exists_or_was_offered(vault):
    root, *_, agent, pipeline = vault
    shelf_note(root, "Topics/Heat.md")
    papers(vault, "First", "Second")
    agent.places = {"First": ("Geometry", ["Entropy"]), "Second": ("Geometry", ["Entropy"])}
    pipeline.sync()
    first, second = review(pipeline, "First"), review(pipeline, "Second")

    def decide(row, **choice):
        decision = {"id": row["id"], "decision": "approved", **choice}
        return pipeline.decide({"decisions": [decision]})

    for choice in ({"topics": ["Invented"]}, {"field": "Fields/Gone.md"}):
        with pytest.raises(VaultError, match="no longer exists; reload"):
            decide(first, **choice)
    with pytest.raises(VaultError, match="list of texts"):
        decide(first, topics="Entropy")
    assert not (root / FIRST).exists()
    decide(first, field=None, topics=["Topics/Heat.md"])
    assert meta(root, FIRST) == (None, ["[[Topics/Heat]]"])
    assert not list((root / "Fields").glob("*.md")) and not (root / "Topics/Entropy.md").exists()
    # A proposal whose note the user wrote meanwhile is that note.
    shelf_note(root, "Topics/ENTROPY.md")
    assert review(pipeline, "Second")["topics"] == ["Topics/ENTROPY.md"]
    decide(second, topics=["Entropy"])
    assert meta(root, SECOND) == ("[[Fields/Geometry]]", ["[[Topics/ENTROPY]]"])


def test_odd_answers_of_the_agent_place_nothing_wrong(vault):
    root, *_, agent, pipeline = vault
    shelf_note(root, "Fields/Thermodynamics.md")
    papers(vault, "First", "Second")
    agent.organizing = lambda payload: {
        "new_fields": [],
        "new_topics": [
            {"name": "thermodynamics", "about": "The whole field again."},
            {"name": "A", "about": "a"},
            {"name": "B", "about": "b"},
            {"name": "C", "about": "c"},
            {"name": "D", "about": "d"},
        ],
        # Undescribed names, an id of the wrong kind, too many topics, a missing entry.
        "entries": [
            {"id": "E1", "field": "Unknown", "topics": ["F1", "Thermodynamics", *"ABACD"]},
            {"id": "E9", "field": "F1", "topics": []},
        ],
    }
    assert pipeline.sync()["complete"]
    first, second = review(pipeline, "First"), review(pipeline, "Second")
    assert (first["field"], first["topics"]) == (None, ["A", "B", "C"])
    assert (second["field"], second["topics"]) == (None, [])


def test_a_failed_suggestion_blocks_no_review_and_is_asked_again(vault):
    root, *_, agent, pipeline = vault
    papers(vault, "First", "Second")
    agent.fail_role = "organizing"
    report = pipeline.sync()
    assert not report["complete"]
    first = review(pipeline, "First")
    assert (first["field"], first["topics"]) == (None, [])
    pipeline.decide({"decisions": [{"id": first["id"], "decision": "approved"}]})
    assert meta(root, FIRST) == (None, [])
    agent.fail_role = None
    assert pipeline.sync(retry=True)["complete"]
    assert review(pipeline, "Second")["topics"] == ["Synthetic topic"]


def test_what_the_user_set_in_a_note_wins_over_a_suggestion(vault):
    root, *_, agent, pipeline = vault
    shelf_note(root, "Fields/Mine.md")
    shelf_note(root, "Topics/My topic.md")
    papers(vault, "First", notion=["stochastic work"])
    lead = root / "Concepts/stochastic work.md"
    lead.write_text(
        "---\nkind: concept\nstatus: lead\nfield: '[[Mine]]'\n"
        "topics: ['[[Topics/My topic|x]]', free text]\n---\n# stochastic work\n"
    )
    agent.places = {"stochastic work": ("Other", ["Other topic"])}
    pipeline.sync()
    assert [e["title"] for e in asked(agent)[0]["entries"]] == ["First"]
    approve(pipeline)
    assert meta(root, WORK) == ("[[Fields/Mine]]", ["[[Topics/My topic]]"])
    # A new reading keeps the place of the note, too.
    pipeline.sync(reread=["zotero:PAPER001"])
    assert review(pipeline, "First")["topics"] == ["Topics/Synthetic topic.md"]


def existing(vault):
    """Two paper notes without a place, a rumor and a personal note."""
    root, *_, agent, pipeline = vault
    papers(vault, "First", "Second")
    agent.fail_role = "organizing"
    (root / "Concepts/Rumor.md").write_text("---\nkind: concept\nstatus: lead\n---\n# Rumor\n")
    (root / "My Notes/Mine.md").write_text("Mine.\n")
    pipeline.sync()
    approve(pipeline)
    agent.fail_role = None
    assert meta(root, FIRST) == meta(root, SECOND) == (None, [])
    return root, agent, pipeline


def test_existing_notes_are_placed_on_request_without_reading_them_again(vault):
    root, agent, pipeline = existing(vault)
    before = {n: (root / n).read_bytes() for n in ("Concepts/Rumor.md", "My Notes/Mine.md")}
    text = (root / FIRST).read_text()
    (root / FIRST).write_text(text.replace("topics: []\n", "topics: [Old text]\nrating: 5\n"))
    agent.places = {"First": ("Geometry", ["Entropy"]), "Second": ("Geometry", ["Entropy"])}
    calls = len(agent.calls)
    result = pipeline.organize()
    assert result["changes"] == 2 and agent.roles(calls) == ["organizing"]
    assert [e["title"] for e in asked(agent)[-1]["entries"]] == ["First", "Second"]
    [places] = pipeline.reviews()["reviews"]
    assert places["kind"] == "organize" and len(places["entries"]) == 2
    row = places["entries"][0]
    assert row["now"] == {"field": None, "topics": []} and row["topics"] == ["Entropy"]
    with pytest.raises(VaultError, match="reload it before deciding"):
        pipeline.decide(
            {"decisions": [{"id": places["id"], "decision": "approved", "entries": [{"id": "x"}]}]}
        )
    # Only what stays ticked is written, and nothing else of the note changes.
    chosen = [{"id": row["id"], "field": None, "topics": ["Entropy"]}]
    pipeline.decide(
        {"decisions": [{"id": places["id"], "decision": "approved", "entries": chosen}]}
    )
    assert meta(root, FIRST) == (None, ["[[Topics/Entropy]]"]) and meta(root, SECOND) == (None, [])
    assert "rating: 5\n" in (root / FIRST).read_text()
    assert before == {n: (root / n).read_bytes() for n in before}


def test_a_new_request_replaces_the_last_one_and_may_find_nothing(vault):
    root, agent, pipeline = existing(vault)
    agent.topics = ["Entropy"]
    pipeline.organize()
    assert pipeline.organize()["changes"] == 2
    [places] = pipeline.reviews()["reviews"]
    pipeline.decide({"decisions": [{"id": places["id"], "decision": "approved"}]})
    assert meta(root, SECOND) == (None, ["[[Topics/Entropy]]"])
    result = pipeline.organize()
    assert result["changes"] == 0 and "already" in result["message"]
    # No opinion is no reason to empty a note.
    shelf_note(root, "Topics/Another.md")
    agent.topics = []
    assert pipeline.organize()["changes"] == 0 and pipeline.reviews() == {"reviews": []}


def test_a_large_vault_is_asked_in_parts_that_share_their_proposals(vault, monkeypatch):
    monkeypatch.setattr("research_vault.organizing.BATCH", 2)
    agent, pipeline = vault[3], vault[4]
    papers(vault, "First", "Second", "Third")
    agent.places = {t: ("Geometry", ["Entropy"]) for t in ("First", "Second", "Third")}
    pipeline.sync()
    one, two = asked(agent)
    assert [len(p["entries"]) for p in (one, two)] == [2, 1] and one["topics"] == []
    assert two["topics"] == [{"id": "T1", "name": "Entropy", "about": "About Entropy."}]
    assert review(pipeline, "Third")["choices"]["topics"][0]["about"] == "About Entropy."


def test_the_main_question_is_context_for_agents_that_connect_not_for_readers(vault):
    root, _, z, agent, pipeline = vault
    papers(vault, "First", "Second", "Third", notion=["stochastic work"])
    config = configure(root, project={"main_question": "How much does\n erasing cost?"})
    pipeline = Pipeline(config, z, agent)
    pipeline.sync()
    told = {r for r, p in agent.calls if p.get("main_question") == "How much does erasing cost?"}
    assert told == {"linking", "concepts", "organizing"}
    assert "**Main question:** How much does erasing cost?\n" in (root / "Home.md").read_text()
    # Another question asks no agent and reads nothing again.
    approve(pipeline)
    pipeline.sync()
    calls = len(agent.calls)
    Pipeline(configure(root, project={"main_question": "Another?"}), z, agent).sync()
    assert len(agent.calls) == calls


def test_the_main_question_is_saved_from_project_setup(vault):
    root = vault[0]
    config = Config.load(root)
    report = inspect_project(config, list_collections=False)
    assert report["main_question"] == ""
    request = {"plan_token": report["plan_token"], "source_roots": report["source_roots"]}
    request |= {"works": [], "main_question": " What is\nheat? "}
    saved = save_project(config, request)
    assert saved["main_question"] == "What is heat?" == Config.load(root).main_question
    assert "**Main question:** What is heat?" in (root / "Home.md").read_text()
    save_project(config, {**request, "plan_token": saved["plan_token"], "main_question": ""})
    assert "Main question" not in (root / "Home.md").read_text()
    for wrong in ({"main_question": "x" * 1001}, {"main_question": 3}, {"other": "x"}):
        with pytest.raises(VaultError, match="project"):
            configure(root, project=wrong)


def test_starting_over_keeps_fields_topics_and_the_question(vault):
    root, _, z, agent, _ = vault
    pipeline = Pipeline(configure(root, project={"main_question": "Why?"}), z, agent)
    papers(vault, "First")
    agent.places = {"First": ("Geometry", ["Entropy"])}
    pipeline.sync()
    approve(pipeline)
    git_init(root)
    reset.execute(pipeline, reset.plan(pipeline)["plan_token"])
    assert not (root / FIRST).exists()
    assert (root / "Fields/Geometry.md").exists() and (root / "Topics/Entropy.md").exists()
    assert "**Main question:** Why?" in (root / "Home.md").read_text()


def test_the_command_runs_from_a_terminal(vault, monkeypatch, capsys):
    root, agent, pipeline = existing(vault)
    agent.topics = ["Entropy"]
    monkeypatch.setattr(
        "research_vault.cli.Pipeline",
        lambda config, progress: Pipeline(config, vault[2], agent, progress),
    )
    assert main(["--vault", str(root), "organize", "--control-id", "a" * 32]) == 0
    assert json.loads(capsys.readouterr().out)["changes"] == 2
