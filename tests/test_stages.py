"""Summarize, Find Concepts and Links, and Tidy Vault run as separate operations."""

from __future__ import annotations

import yaml
from conftest import approve_summaries, decide, link, write_pdf
from test_pipeline import add_paper, proposals

from research_vault.config import Config
from research_vault.pipeline import Pipeline
from research_vault.storage import VaultError

PAPER = "Literature/Synthetic item — PAPER001.md"


def roles(agent, start=0):
    return [role for role, _ in agent.calls[start:]]


def reviewing(vault):
    """The vault's pipeline with review_summaries switched on."""
    root, _, z, agent, _ = vault
    data = yaml.safe_load((root / "config.yaml").read_text())
    data["review_summaries"] = True
    (root / "config.yaml").write_text(yaml.safe_dump(data))
    return Pipeline(Config.load(root), z, agent)


def test_summarize_never_reasons_and_links_never_summarize_or_read_zotero(vault):
    root, _, z, agent, pipeline = vault
    add_paper(vault)
    agent.links = [link()]
    report = pipeline.sync(stage="summaries")
    assert (root / PAPER).exists()
    assert set(roles(agent)) == {"literature"}
    assert report["links_pending"] and pipeline.status()["status"] == "links_pending"

    z.fail = True  # Linking works on the notes in the vault, without Zotero.
    start = len(agent.calls)
    report = pipeline.sync(stage="links")
    assert set(roles(agent, start)) == {"concepts", "linking"}
    assert len(proposals(pipeline, "link")) == 1
    assert not report["links_pending"]
    assert pipeline.state()["membership"] == ["PAPER001"]
    # Nothing changed: a second run asks no agent.
    start = len(agent.calls)
    pipeline.sync(stage="links")
    assert roles(agent, start) == []


def test_tidy_suggests_revisions_without_touching_links_progress(vault):
    root, _, z, agent, pipeline = vault
    add_paper(vault)
    pipeline.sync(stage="summaries")
    pipeline.sync(stage="links")
    before = {k: pipeline.state().get(k) for k in ("graph_notes", "graph_digest", "graph_error")}
    z.fail = True
    start = len(agent.calls)
    report = pipeline.tidy()
    assert set(roles(agent, start)) == {"synthesis", "maintenance"}
    assert report["concept_overlaps"] == 0
    assert {k: pipeline.state().get(k) for k in before} == before
    # Finished revision jobs are not asked again.
    start = len(agent.calls)
    pipeline.tidy()
    assert roles(agent, start) == []


def test_tidy_compares_each_group_of_overlapping_concepts_once(vault):
    root, _, _, agent, pipeline = vault
    add_paper(vault)
    first, second = link(), link(target="Concepts/mechanisms.md")
    second["target_concept"]["title"] = "Mechanisms"
    agent.links = [first, second]
    pipeline.sync(stage="summaries")
    pipeline.sync(stage="links")
    original = agent.run

    def run(role, payload):
        if role != "consolidation":
            return original(role, payload)
        agent.calls.append((role, payload))
        return {
            "consolidations": [
                {
                    "operation": "keep-separate",
                    "canonical": None,
                    "explanation": "Different scopes.",
                    "distinctions": "One is general, one lists instances.",
                    "evidence": [{"note": PAPER, "quote": "Synthetic scientific evidence."}],
                    "links": [],
                }
            ]
        }

    agent.run = run
    report = pipeline.tidy()
    assert report["concept_overlaps"] == 1 and len(report["consolidation_suggestions"]) == 1
    assert roles(agent).count("consolidation") == 1
    [suggestion] = proposals(pipeline, "consolidation")
    decide(root, pipeline.state(), suggestion, "rejected")
    # A decided comparison is not asked again by later runs.
    report = pipeline.tidy()
    assert report["concept_overlaps"] == 0
    assert roles(agent).count("consolidation") == 1


def test_review_summaries_holds_verified_summaries_until_applied(vault):
    root = vault[0]
    agent = vault[3]
    add_paper(vault)
    agent.links = [link()]
    pipeline = reviewing(vault)
    report = pipeline.sync(stage="summaries")
    assert not (root / PAPER).exists()
    [claim] = proposals(pipeline, "claim")
    review = (root / pipeline.state()["proposals"][claim]["path"]).read_text()
    assert "SUMMARY DRAFT FOR YOUR REVIEW" in review and "UNVERIFIED" not in review
    assert report["pending_claim_reviews"] == 1
    # Only approved notes take part in concepts and links.
    start = len(agent.calls)
    pipeline.sync(stage="links")
    assert roles(agent, start) == []
    decide(root, pipeline.state(), claim)
    pipeline.apply()
    text = (root / PAPER).read_text()
    assert "Human-reviewed draft" in text and "verification warnings" not in text
    pipeline.sync(stage="links")
    assert len(proposals(pipeline, "link")) == 1


def test_resummarize_requires_a_known_document_and_the_summaries_stage(vault):
    add_paper(vault)
    pipeline = vault[-1]
    pipeline.sync(stage="summaries")
    for stage, ids, message in (
        ("links", ["PAPER001"], "Only summarizing"),
        ("summaries", ["NOTAKEY1"], "Nothing to re-summarize"),
        ("everything", [], "Unknown stage"),
    ):
        try:
            pipeline.sync(stage=stage, resummarize=ids)
        except VaultError as exc:
            assert message in str(exc)
        else:
            raise AssertionError(f"{stage} {ids} was accepted")


def test_home_dashboard_follows_the_three_operations(vault):
    root, _, _, agent, pipeline = vault
    home = root / "Home.md"
    add_paper(vault)
    agent.links = [link()]
    pipeline.sync(stage="summaries")
    text = home.read_text(encoding="utf-8")
    assert "**Status:** Summaries done; concepts and links pending" in text
    assert "**Next step:** Run Find Concepts and Links." in text
    assert "Papers summarized in depth: 1" in text
    assert "- Concepts and links: pending for new or changed notes" in text
    summarize, links, tidy = (
        text.split(f"### {name}")[1].split("Last run: ")[1].split("\n")[0]
        for name in ("Summarize", "Find Concepts and Links", "Tidy Vault")
    )
    assert summarize.endswith("(complete)") and links == tidy == "never"
    assert "- Summarize: complete" in text

    pipeline.sync(stage="links")
    text = home.read_text(encoding="utf-8")
    assert "- Concepts and links: up to date" in text and "- Link reviews pending: 1" in text
    assert "**Next step:** Decide the pending reviews" in text
    assert "- Find Concepts and Links: complete" in text
    assert "### Tidy Vault\n\nLast run: never" in text

    # Approving and applying the link brings the dashboard up to date without a run.
    decide(root, pipeline.state(), next(iter(proposals(pipeline, "link"))))
    pipeline.apply()
    text = home.read_text(encoding="utf-8")
    assert "- Link reviews pending: 0" in text and "Approved, waiting to be applied: 0" in text

    # A failed operation is reported under its own name, with how to resume.
    pipeline.current_stage = "tidy"
    pipeline.report_error("Synthetic failure")
    text = home.read_text(encoding="utf-8")
    assert "**Status:** Failed" in text and "- Tidy Vault: failed" in text
    assert "then run Tidy Vault again." in text
    assert text.split("### Tidy Vault\n\nLast run: ")[1].split("\n")[0].endswith("(failed)")
    assert "### Summarize\n\nLast run: " in text and "Last run: never" not in text


def test_without_a_setting_nothing_reaches_the_vault_before_approval(vault):
    """A config without review_summaries reviews every summary: no note, and so no graph
    node, exists for a paper, a summary-only item, an unreadable PDF or a manuscript
    until its summary is approved and applied."""
    root, sources, z, agent, _ = vault
    data = yaml.safe_load((root / "config.yaml").read_text())
    data.pop("review_summaries")
    (root / "config.yaml").write_text(yaml.safe_dump(data))
    add_paper(vault)
    z.paper(
        "BOOK0001",
        [("PDF00010", write_pdf(sources / "book.pdf"), "main")],
        tags=[{"tag": "research-vault:summary-only"}],
    )
    broken = sources / "broken.pdf"
    broken.write_bytes(b"Not PDF text")
    z.paper("BROKEN01", [("PDF00020", broken, "main")])
    draft = sources / "draft.tex"
    draft.write_text("\\section{Results}\nScientific manuscript claims.")
    work = {
        "id": "draft1",
        "title": "Draft",
        "document_type": "manuscript",
        "status": "draft",
        "source_type": "latex",
        "source_path": str(draft),
    }
    (root / "works.yaml").write_text(yaml.safe_dump({"works": [work]}))
    pipeline = Pipeline(Config.load(root), z, agent)
    assert pipeline.config.review_summaries

    pipeline.sync(stage="summaries")
    notes = [
        p for folder in ("Literature", "My Work", "Concepts") for p in (root / folder).glob("*.md")
    ]
    assert notes == []
    assert len(proposals(pipeline, "claim")) == 3  # The unreadable PDF has nothing to review.
    start = len(agent.calls)
    pipeline.sync(stage="links")
    assert roles(agent, start) == []

    assert approve_summaries(root, pipeline) == 3
    assert sorted(p.name for p in (root / "Literature").glob("*.md")) == [
        "Synthetic item — BOOK0001.md",
        PAPER.removeprefix("Literature/"),
    ]
    assert (root / "My Work/draft1.md").exists()


def test_edits_to_a_summary_draft_reach_the_note(vault):
    """The note gets the draft as the user edited it in the review file, including links
    they typed and verification remarks they removed; nothing re-adds those remarks."""
    root = vault[0]
    add_paper(vault)
    pipeline = reviewing(vault)
    pipeline.sync(stage="summaries")
    [claim] = proposals(pipeline, "claim")
    path = root / pipeline.state()["proposals"][claim]["path"]
    review = path.read_text()
    assert "Edit the draft below directly" in review
    limitation = next(line for line in review.splitlines() if "Processing limitation" in line)
    uncertainty = next(line for line in review.splitlines() if "are unverified" in line)
    edited = review.replace(limitation, "Checked against the PDF by me. See [[My reading]].")
    edited = edited.replace(uncertainty, "- Equations checked by hand.")
    path.write_text(edited)
    report = pipeline.review_status()
    assert next(i for i in report["items"] if i["id"] == claim)["summary"]["edited"] is True
    decide(root, pipeline.state(), claim)
    pipeline.apply()
    text = (root / PAPER).read_text()
    assert "Checked against the PDF by me. See [[My reading]]." in text
    assert "Processing limitation" not in text and "unverified" not in text.casefold()
    assert f"Human-reviewed draft (approval {claim}), edited by the reviewer." in text
    assert "You may edit the draft below this line" not in text
    # The edited note is the user's: a later sync leaves it alone.
    pipeline.sync(stage="summaries")
    assert (root / PAPER).read_text() == text


def test_an_edited_draft_may_not_break_the_managed_section(vault):
    root = vault[0]
    add_paper(vault)
    pipeline = reviewing(vault)
    pipeline.sync(stage="summaries")
    [claim] = proposals(pipeline, "claim")
    path = root / pipeline.state()["proposals"][claim]["path"]
    path.write_text(path.read_text() + "\n<!-- managed:end -->\n")
    decide(root, pipeline.state(), claim)
    try:
        pipeline.apply()
    except VaultError as exc:
        assert "'<!--'" in str(exc)
    else:
        raise AssertionError("an edit with a comment marker must not apply")
    assert not (root / PAPER).exists()
