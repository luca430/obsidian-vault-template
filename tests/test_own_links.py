"""Links the user makes in the Research Log: the same lines and records as the agents'."""

from __future__ import annotations

import json

import pytest
from conftest import add_paper, approve

from research_vault.cli import main
from research_vault.entries import cut_link, properties
from research_vault.pipeline import Pipeline
from research_vault.storage import VaultError

FIRST, SECOND, MINE = "Literature/First.md", "Literature/Second.md", "My Notes/Mine.md"


@pytest.fixture
def linked(vault):
    """Two approved papers without any link, and a short note of the user."""
    root, *_, agent, pipeline = vault
    for n, title in enumerate(("First", "Second"), 1):
        add_paper(vault, n, title, 1990 + n)
        agent.ideas[title] = [(f"{title} states a result.", [f"notion {n}"], True)]
    (root / MINE).write_text("# Mine\n\nShort.\n", encoding="utf-8")
    pipeline.sync()
    approve(pipeline)
    return root, agent, pipeline


def read(root, name):
    return (root / name).read_text(encoding="utf-8")


def line(root, name, block="i1"):
    return next(x for x in read(root, name).splitlines() if x.endswith(f"^{block}"))


def link(source, target, relation="applies", **more):
    if source.startswith("Literature/"):
        more = {"idea": "i1", **more}
    return {"source": source, "target": target, "relation": relation, **more}


def test_a_link_is_written_inside_the_idea_like_one_of_an_agent(linked):
    root, agent, pipeline = linked
    calls = len(agent.calls)
    result = pipeline.link("add", {"links": [link(FIRST, SECOND, "supports", target_idea="i1")]})
    assert result["notes"] == [FIRST] and len(agent.calls) == calls
    written = line(root, FIRST)
    assert " → *supports* [[Literature/Second#^i1|Author2 1992]] ([p. 1]" in written
    assert "Links written: 1" in read(root, "Home.md")
    # The second one joins it, in the same line.
    pipeline.link("add", {"links": [link(FIRST, MINE, "contradicts")]})
    assert " · *contradicts* [[My Notes/Mine|Mine]] ([p. 1]" in line(root, FIRST)
    # The short note was only linked, not read.
    assert not any(d["id"] == f"note:{MINE}" for d in pipeline.status()["documents"])
    assert pipeline.sync()["read"] == []


def test_an_agent_knows_the_links_of_the_user(linked):
    root, agent, pipeline = linked
    pipeline.link("add", {"links": [link(FIRST, SECOND, "supports")]})
    before = read(root, FIRST)
    agent.links = [
        ("First states", "Second states", "supports"),
        ("Second states", "First states", "supports"),
        ("Second states", "First states", "applies"),
    ]
    agent.ideas["Second"] = [("Second states a better result.", [], True)]
    pipeline.sync(reread=["zotero:PAPER002"])
    [review] = pipeline.reviews()["reviews"]
    assert [k["relation"] for k in review["links"]] == ["applies"]
    assert read(root, FIRST) == before


def test_a_new_reading_offers_the_links_of_the_user_again(linked):
    root, agent, pipeline = linked
    pipeline.link("add", {"links": [link(FIRST, SECOND, "supports")]})
    # Another quote gives the idea a new id; the link goes to the most similar one.
    add_paper((root, root.parent, pipeline.zotero, None, None), 1, "First", 1991, text="New words.")
    agent.ideas["First"] = [
        ("Unrelated statement.", [], True),
        ("First states a better result.", [], True),
    ]
    pipeline.sync(reread=["zotero:PAPER001"])
    [review] = pipeline.reviews()["reviews"]
    [kept] = review["links"]
    assert kept["yours"] and kept["relation"] == "supports"
    before = read(root, FIRST)
    for source, target in ((FIRST, MINE), (SECOND, FIRST)):
        with pytest.raises(VaultError, match="new reading in Reviews"):
            pipeline.link("add", {"links": [link(source, target)]})
    assert read(root, FIRST) == before
    approve(pipeline)
    text = read(root, FIRST)
    assert text.count("*supports* [[Literature/Second|") == 1
    assert next(x for x in text.splitlines() if "*supports*" in x).startswith("- First states a")
    pipeline.sync(reread=["zotero:PAPER001"])
    assert [k["yours"] for k in pipeline.reviews()["reviews"][0]["links"]] == [True]


def test_a_link_unticked_in_the_review_is_gone(linked):
    root, agent, pipeline = linked
    pipeline.link("add", {"links": [link(FIRST, SECOND, "supports")]})
    pipeline.sync(reread=["zotero:PAPER001"])
    approve(pipeline, links=[])
    assert "*supports*" not in read(root, FIRST)
    agent.links = [("First states", "Second states", "supports")]
    agent.ideas["First"] = [("First states a better result.", [], True)]
    pipeline.sync(reread=["zotero:PAPER001"])
    assert pipeline.reviews()["reviews"][0]["links"] == []


def test_two_papers_share_a_new_concept_that_then_develops(linked):
    root, agent, pipeline = linked
    (root / "Topics/Heat.md").write_text("# Heat\n")
    request = {
        "concept": {"name": "Hidden symmetry", "why": "Both use it.", "topic": "Topics/Heat.md"},
        "links": [link(FIRST, None, explanation="Uses it."), link(SECOND, None)],
    }
    result = pipeline.link("add", request)
    name = "Concepts/Hidden symmetry.md"
    assert result["concept"] == name and result["notes"] == [name, FIRST, SECOND]
    assert properties(read(root, name)) == {
        "kind": "concept",
        "status": "lead",
        "topics": ["[[Topics/Heat]]"],
    }
    for paper in (FIRST, SECOND):
        assert " → *applies* [[Concepts/Hidden symmetry|Hidden symmetry]] (" in line(root, paper)
    with pytest.raises(VaultError, match="already exists"):
        pipeline.link("add", request)
    # The links say which ideas involve it, so the next update drafts it from them.
    pipeline.sync()
    [concept] = pipeline.reviews()["reviews"]
    assert concept["mode"] == "lead" and concept["uses"] == []
    sent = next(p for role, p in reversed(agent.calls) if role == "concepts")
    assert [i["text"] for i in sent["ideas"]] == [
        "First states a result.",
        "Second states a result.",
    ]
    approve(pipeline)
    text = read(root, name)
    literature = text.partition("## Relevant literature")[2].partition("<!-- managed:end")[0]
    assert literature.count("[[Literature/First") == literature.count("[[Literature/Second") == 1
    assert "Both use it." in text.partition("## Your additions")[2]
    calls = len(agent.calls)
    pipeline.sync()
    assert len(agent.calls) == calls and pipeline.reviews()["reviews"] == []


def test_rumors_and_notes_of_the_user_get_their_usual_section(linked):
    root, _, pipeline = linked
    for name in ("A", "B"):
        (root / f"Concepts/{name}.md").write_text(
            f"---\nkind: concept\nstatus: lead\n---\n# {name}\n\nText.\n"
        )
    a, b = "Concepts/A.md", "Concepts/B.md"
    originals = read(root, a), read(root, MINE)
    (root / MINE).write_text(originals[1] + "See [[Concepts/A]].\n")
    pipeline.link("add", {"links": [link(a, b, "generalizes", explanation="It is wider.")]})
    pipeline.link("add", {"links": [link(MINE, a, "applies")]})
    assert read(root, a) == originals[0] + (
        "\n## Related concepts\n\n- *generalizes* [[Concepts/B|B]]: It is wider.\n"
    )
    assert read(root, MINE).endswith(
        "See [[Concepts/A]].\n\n## Connections\n\n- *applies* [[Concepts/A|A]]\n"
    )
    # Removing them leaves nothing behind.
    pipeline.link("remove", {"source": a, "target": b, "relation": "generalizes"})
    pipeline.link("remove", {"source": MINE, "target": a, "relation": "applies"})
    assert read(root, a) == originals[0]
    assert read(root, MINE) == originals[1] + "See [[Concepts/A]].\n"


def test_a_rumor_keeps_its_links_when_it_becomes_a_concept(linked):
    root, agent, pipeline = linked
    for name in ("A", "B"):
        (root / f"Concepts/{name}.md").write_text(
            f"---\nkind: concept\nstatus: lead\n---\n# {name}\n\nText.\n"
        )
    a, b = "Concepts/A.md", "Concepts/B.md"
    pipeline.link("add", {"links": [link(a, b, "generalizes"), link(FIRST, a)]})
    pipeline.sync()
    approve(pipeline)
    text = read(root, a)
    managed, _, own = text.partition("<!-- managed:end -->")
    assert "## Related concepts\n\n- *generalizes* [[Concepts/B|B]]" in managed
    assert "Text." in own and "Related concepts" not in own


def test_a_link_of_an_agent_is_removed_and_not_proposed_again(linked):
    root, agent, pipeline = linked
    agent.links = [("First states", "Second states", "supports")]
    before = read(root, FIRST)
    pipeline.sync(reread=["zotero:PAPER001"])
    approve(pipeline)
    assert "*supports*" in line(root, FIRST)
    request = {"source": FIRST, "target": SECOND, "relation": "supports", "idea": "i1"}
    pipeline.link("remove", request)
    assert read(root, FIRST) == before
    with pytest.raises(VaultError, match="own text"):
        pipeline.link("remove", request)
    pipeline.sync(reread=["zotero:PAPER001"])
    assert pipeline.reviews()["reviews"][0]["links"] == []
    approve(pipeline)
    # The user may think again.
    pipeline.link("add", {"links": [link(FIRST, SECOND, "supports")]})
    assert "*supports*" in line(root, FIRST)


@pytest.mark.parametrize(
    ("request_", "message"),
    [
        ({}, "Choose two entries"),
        ({"links": [link(FIRST, FIRST)]}, "itself"),
        ({"links": [link(FIRST, SECOND, "invents")]}, "how the two are related"),
        ({"links": [link(FIRST, SECOND, idea=None)]}, "Choose the idea"),
        ({"links": [link(FIRST, SECOND, idea="i9")]}, "no longer in the note"),
        ({"links": [link(FIRST, "../secret.md")]}, "no longer exists"),
        ({"links": [link(FIRST, "Fields/F.md")]}, "not written by the tool"),
        ({"links": [link(FIRST, None)], "concept": {"name": " ] "}}, "already exists|name"),
        ({"links": [link(FIRST, SECOND), link(FIRST, SECOND)]}, "already linked"),
    ],
)
def test_a_wrong_request_changes_nothing(linked, request_, message):
    root, _, pipeline = linked
    (root / "Fields/F.md").write_text("# F\n")
    before = {p: p.read_bytes() for p in root.rglob("*.md")}
    state = read(root, ".pipeline/state.json")
    with pytest.raises(VaultError, match=message):
        pipeline.link("add", request_)
    assert {p: p.read_bytes() for p in root.rglob("*.md")} == before
    assert read(root, ".pipeline/state.json") == state


def test_only_the_named_link_is_cut():
    a, b = "*applies* [[Concepts/A|A]]", "*supports* [[Concepts/A#^i2|A]]"
    text = f"- One → {a} · {b} (p. 1) ^i1\n- Two → {a} ^i2\n"
    assert (
        cut_link(text, "Concepts/A.md", "applies") == f"- One → {b} (p. 1) ^i1\n- Two → {a} ^i2\n"
    )
    assert (
        cut_link(text, "Concepts/A.md", "applies", "i2")
        == f"- One → {a} · {b} (p. 1) ^i1\n- Two ^i2\n"
    )
    assert (
        cut_link(text, "Concepts/A.md", "supports") == f"- One → {a} (p. 1) ^i1\n- Two → {a} ^i2\n"
    )
    assert cut_link("It *applies* [[Concepts/A]] here.\n", "Concepts/A.md", "applies") is None


def test_the_command_reads_a_request_once(linked, monkeypatch, capsys):
    root, agent, pipeline = linked
    monkeypatch.setattr(
        "research_vault.cli.Pipeline",
        lambda config, progress: Pipeline(config, pipeline.zotero, agent, progress),
    )
    path = root / f".pipeline/link-request-{'a' * 32}.json"
    path.write_text(json.dumps({"links": [link(FIRST, SECOND, "supports")]}))
    assert main(["--vault", str(root), "link", "add", "--request-id", "a" * 32]) == 0
    assert json.loads(capsys.readouterr().out)["linked"] == 1 and not path.exists()
    assert main(["--vault", str(root), "link", "add", "--request-id", "../x"]) == 1
