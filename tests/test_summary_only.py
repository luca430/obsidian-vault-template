"""Summary-only literature: one quick overview, no concepts and no proposed links."""

from __future__ import annotations

import pymupdf
import pytest
import yaml
from conftest import link, write_pdf

from research_vault.config import Config
from research_vault.notes import set_analysis
from research_vault.pipeline import Pipeline
from research_vault.project_settings import inspect_project, save_project
from research_vault.scientific import graph_signature, summary_only
from research_vault.storage import VaultError, frontmatter

BOOK = "Literature/Synthetic item — BOOK0001.md"
PAPER = "Literature/Synthetic item — PAPER001.md"


def write_book(path, pages=12):
    document = pymupdf.open()
    for number in range(1, pages + 1):
        page = document.new_page()
        text = f"Chapter {number} opening text about topic {number}.\n" + (
            f"Synthetic sentence {number} on a broad scientific subject.\n" * 25
        )
        page.insert_textbox(pymupdf.Rect(72, 72, 540, 770), text, fontsize=9)
    document.save(path)
    document.close()
    return path


def configure(root, **sections):
    data = yaml.safe_load((root / "config.yaml").read_text())
    data.update(sections)
    (root / "config.yaml").write_text(yaml.safe_dump(data))
    return Config.load(root)


def roles(agent):
    return [role for role, _ in agent.calls]


def mentions(agent, note, *selected):
    return [
        role
        for role, payload in agent.calls
        if role in selected and note in str(payload.get("notes", {}).keys())
    ]


@pytest.fixture
def book_vault(vault):
    root, sources, z, agent, _ = vault
    config = configure(root, processing={"overview_chars": 4000})
    pipeline = Pipeline(config, z, agent)
    book = write_book(sources / "book.pdf")
    supplement = write_pdf(sources / "supplement.pdf", "Supplementary book material.")
    z.paper(
        "BOOK0001",
        [("PDF00010", book, "main"), ("PDF00011", supplement, "supplementary")],
        tags=[{"tag": "Research-Vault:Summary-Only"}],
    )
    paper = write_pdf(sources / "paper.pdf")
    z.paper("PAPER001", [("PDF00001", paper, "main")])
    return root, sources, z, agent, pipeline


def test_tagged_parent_gets_one_bounded_overview_and_no_graph_work(book_vault):
    root, _, _, agent, pipeline = book_vault
    pipeline.sync()
    overviews = [p for r, p in agent.calls if r == "overview"]
    assert len(overviews) == 1
    assert not [p for r, p in agent.calls if r == "literature" and p["item_key"] == "BOOK0001"]
    payload = overviews[0]
    assert {page["source"] for page in payload["pages"]} == {"PDF00010"}
    supplied = {page["locator"] for page in payload["pages"]}
    assert "page 1" in supplied and "page 12" not in supplied
    assert payload["overview_coverage"][0]["total_pages"] == 12
    assert any("Chapter 12" in hint["heading"] for hint in payload["source_outline_hints"])

    text = (root / BOOK).read_text()
    meta, _ = frontmatter(text)
    assert meta["analysis"] == "summary-only" and meta["id"] == "zotero:BOOK0001"
    assert "Summary-only overview." in text and "Later pages were not read." in text
    assert "Attachments not read: PDF00011 (supplementary)." in text
    assert "PDF00010 — page 12" not in text
    assert summary_only(text) and not summary_only((root / PAPER).read_text())

    assert not mentions(agent, BOOK, "concepts", "linking", "synthesis", "maintenance")
    assert mentions(agent, PAPER, "concepts")
    state = pipeline.state()
    assert state["papers"]["BOOK0001"]["completeness"] == "summary_only"
    assert "BOOK0001" in state["last_report"]["summary_only"]
    assert "Concepts/" not in str(state.get("concept_registry", {}).get("documents", {}).keys())
    assert BOOK not in state["concept_registry"]["documents"]
    assert pipeline.status()["status"] != "completed_with_limitations"

    before = len(agent.calls)
    pipeline.sync()
    pipeline.sync(retry=True)
    assert len(agent.calls) == before


def test_summary_only_notes_never_become_link_endpoints(book_vault):
    root, _, _, agent, pipeline = book_vault
    agent.links = [link(source=PAPER, target=BOOK), link(source=PAPER)]
    agent.links[0]["target_concept"] = None
    pipeline.sync()
    targets = {
        r["payload"]["target"]
        for r in pipeline.state()["proposals"].values()
        if r["kind"] == "link"
    }
    assert BOOK not in targets and "Concepts/mechanism.md" in targets


def test_switching_depth_rewrites_only_managed_text_and_restores_the_graph(book_vault):
    root, _, z, agent, pipeline = book_vault
    pipeline.sync()
    note = root / PAPER
    note.write_text(note.read_text() + "\nUSER ADDITION\n")

    config = configure(root, literature={"summary_only": ["PAPER001"]})
    pipeline = Pipeline(config, z, agent)
    agent.calls.clear()
    pipeline.sync()
    assert [p["item_key"] for r, p in agent.calls if r == "overview"] == ["PAPER001"]
    assert "literature" not in roles(agent)
    text = note.read_text()
    assert frontmatter(text)[0]["analysis"] == "summary-only" and "USER ADDITION" in text
    assert PAPER not in pipeline.state()["concept_registry"]["documents"]

    z.items["BOOK0001"]["metadata"]["data"]["tags"] = []
    config = configure(root, literature={"summary_only": []})
    pipeline = Pipeline(config, z, agent)
    agent.calls.clear()
    pipeline.sync()
    assert sorted(p["item_key"] for r, p in agent.calls if r == "literature" and "item_key" in p)
    assert "overview" not in roles(agent)
    for name in (PAPER, BOOK):
        text = (root / name).read_text()
        assert "analysis" not in frontmatter(text)[0]
        assert "Summary-only overview." not in text
    assert "USER ADDITION" in note.read_text()
    assert mentions(agent, BOOK, "concepts")
    assert {PAPER, BOOK} <= set(pipeline.state()["concept_registry"]["documents"])


def test_graph_signature_ignores_summary_only_notes():
    marked = set_analysis(
        "---\nid: zotero:BOOK0001\ngenerated: true\nkind: literature\n---\nBody\n", "summary-only"
    )
    other = "---\nid: zotero:PAPER001\ngenerated: true\nkind: literature\n---\nPaper\n"
    assert graph_signature({BOOK: marked, PAPER: other}, "r") == graph_signature(
        {PAPER: other}, "r"
    )
    # Only Python-generated literature notes are excluded; a personal property is content.
    personal = "---\nanalysis: summary-only\n---\nIdea\n"
    assert not summary_only(personal)


def test_set_analysis_changes_only_its_own_property():
    text = "---\nid: zotero:BOOK0001\n# keep this comment\naliases: [A]\n---\nBody\n"
    marked = set_analysis(text, "summary-only")
    assert marked.startswith("---\nid: zotero:BOOK0001\n# keep this comment\naliases: [A]\n")
    assert frontmatter(marked)[0]["analysis"] == "summary-only"
    assert set_analysis(marked, "summary-only") == marked
    assert set_analysis(marked, None) == text
    assert set_analysis(text, None) == text


@pytest.mark.parametrize(
    "literature",
    [{"summary_only": "BOOK0001"}, {"summary_only": ["book.pdf"]}, {"deep": []}],
)
def test_summary_only_configuration_requires_parent_keys(vault, literature):
    root = vault[0]
    with pytest.raises(VaultError, match="literature"):
        configure(root, literature=literature)


def test_overview_agent_inherits_literature_settings(vault):
    root = vault[0]
    config = configure(
        root, llm={"agents": {"literature": {"provider": "claude", "timeout_seconds": 900}}}
    )
    provider, settings = config.runtime("overview")
    assert provider == "claude" and settings["timeout_seconds"] == 900
    config = configure(
        root,
        llm={"agents": {"literature": "claude", "overview": {"provider": "codex"}}},
    )
    assert config.runtime("overview")[0] == "codex"


def test_project_settings_list_and_save_summary_only_choices(book_vault):
    root, _, _, _, pipeline = book_vault
    pipeline.sync()
    path = root / "config.yaml"
    path.write_text(path.read_text() + "# Local comment\n")
    report = inspect_project(Config.load(root), list_collections=False)
    rows = {row["key"]: row for row in report["literature"]}
    assert report["summary_only"] == []
    assert rows["BOOK0001"]["tagged"] and rows["BOOK0001"]["processed_as"] == "summary_only"
    assert not rows["PAPER001"]["tagged"] and rows["PAPER001"]["processed_as"] == "full"
    assert rows["PAPER001"]["title"] == "Synthetic item"
    request = {k: report[k] for k in ("plan_token", "source_roots", "works", "summary_only")}

    before = path.read_bytes()
    save_project(Config.load(root), request)
    assert path.read_bytes() == before

    request["summary_only"] = ["PAPER001", "LATER001", "PAPER001"]
    report = save_project(Config.load(root), request)
    assert Config.load(root).data["literature"] == {"summary_only": ["PAPER001", "LATER001"]}
    assert report["summary_only"] == ["PAPER001", "LATER001"]
    assert "# Local comment" in path.read_text()

    before = path.read_bytes()
    request = {**request, "plan_token": report["plan_token"], "summary_only": ["book.pdf"]}
    with pytest.raises(VaultError, match="parent item keys"):
        save_project(Config.load(root), request)
    assert path.read_bytes() == before
