from copy import deepcopy

import pytest
from conftest import link

from research_vault.agents import no_edges, validate_output, validate_summary
from research_vault.consolidations import validate_suggestion
from research_vault.reviews import proposal
from research_vault.storage import VaultError, frontmatter


@pytest.mark.parametrize("role", ["literature", "manuscript"])
@pytest.mark.parametrize(
    "math",
    [
        "$[f](x)$",
        "$$\n[f](x)\n$$",
        r"\([f](x)\)",
        "\\[\n[f](x)\n\\]",
        r"$[f](x) + \$1$",
        r"\$5 and $[f](x)$",
        r"\\$[f](x)$",
    ],
)
def test_summaries_allow_function_application_in_math(role, math):
    evidence = [{"source": "SYNTH001", "locator": "page 1", "quote": math}]
    result = {
        "title": "Synthetic summary",
        "summary": f"The source defines {math}.",
        "evidence": evidence,
        "claims": [{"statement": math, "evidence": evidence, "uncertainty": "Unverified."}],
    }
    original = deepcopy(result)

    assert validate_output(role, result) == original
    assert result == original


@pytest.mark.parametrize("role", ["literature", "manuscript"])
def test_verbatim_quotes_with_link_like_notation_are_shown_literally(role):
    # A measure in a LaTeX equation environment, outside $...$ delimiters.
    source = "\\begin{equation}\n  C := \\int_X [P'-P](\\dd x) [[a]] <!-- x -->\n\\end{equation}"
    evidence = [{"source": "SYNTH001", "locator": "page 1", "quote": source}]
    result = {
        "title": "Synthetic summary",
        "summary": "A synthetic definition.",
        "evidence": evidence,
        "claims": [
            {"statement": "Defined.", "evidence": deepcopy(evidence), "uncertainty": "None."}
        ],
    }
    validate_output(role, result)
    quote = result["claims"][0]["evidence"][0]["quote"]
    assert "&#93;(" in quote and "[&#91;" in quote and "&lt;!--" in quote
    no_edges(quote)
    assert validate_output(role, deepcopy(result)) == result  # Cached replays are stable.
    pages = [{"source": "SYNTH001", "locator": "page 1", "text": source}]
    assert validate_summary(result, pages) == []  # The quote still matches its source.
    with pytest.raises(VaultError, match="links or reserved"):
        validate_output(role, {**result, "summary": "[note](Concepts/note.md)"})


@pytest.mark.parametrize(
    "text",
    [
        "[note](Concepts/note.md)",
        "![image](image.png)",
        "[note] \n (target)",
        "$[f](x)$ and [note](target)",
        "[$x$](target)",
        "$[f](x)",
        "$$[f](x)",
        r"\([f](x)",
        r"\[[f](x)",
        r"\$[note](target)\$",
        r"\\([note](target)\\)",
        "$\n[note](target)\n$",
        "$[[note]]$",
        "$$<!-- managed:end -->$$",
        "---\nkind: concept\n---",
    ],
)
def test_links_and_reserved_syntax_remain_forbidden(text):
    with pytest.raises(VaultError, match="links or reserved"):
        no_edges(text)


def test_source_quotes_match_through_typographic_ligatures():
    pages = [
        {
            "source": "SYNTH001",
            "locator": "page 1",
            "text": "Such relations seem not to\nhave been explored in speci\ufb01c systems; \ufb02ow.",
        }
    ]
    evidence = [
        {
            "source": "SYNTH001",
            "locator": "page 1",
            "quote": "have been explored in specific systems; flow.",
        }
    ]
    result = {"evidence": evidence, "claims": []}
    assert validate_summary(result, pages) == []
    different = [{**evidence[0], "quote": "have been explored in general systems"}]
    assert validate_summary({"evidence": different, "claims": []}, pages)


@pytest.mark.parametrize(
    "text",
    [
        "inferred from experiments [514, 515] (p. 37).",
        "see [3] (p. 2) and [12–14] (Sec. 4)",
        "earlier work [7; 9-11]\n(page 5)",
    ],
)
def test_numeric_citations_before_a_parenthetical_are_not_links(text):
    no_edges(text)


@pytest.mark.parametrize(
    "text",
    [
        "[514](target)",
        "[514, 515](target)",
        "[note] (target) after [3] (p. 2)",
        "[see [3] ](target)",
        "[3] (p. 2) then [[note]]",
    ],
)
def test_numeric_citation_allowance_does_not_admit_links(text):
    with pytest.raises(VaultError, match="links or reserved"):
        no_edges(text)


@pytest.mark.parametrize("opener,closer", [("$", "$"), ("$$", "$$"), (r"\(", r"\)")])
def test_math_cannot_mask_links_in_a_different_json_field(opener, closer):
    result = {
        "revisions": [
            {
                "note": "My Notes/synthetic.md",
                "reason": opener,
                "suggestion": "[note](Concepts/note.md)",
                "evidence": [{"note": "My Notes/synthetic.md", "quote": closer}],
            }
        ]
    }
    with pytest.raises(VaultError, match="links or reserved"):
        validate_output("synthesis", result)


def test_decoded_frontmatter_is_rejected_in_nested_output():
    result = {"links": [link()]}
    result["links"][0]["target_concept"]["body"] = "---\nkind: concept\n---"
    with pytest.raises(VaultError, match="links or reserved"):
        validate_output("linking", result)


def test_math_survives_pending_review_serialization():
    math = r"\([f](x)\)"
    note = "My Notes/synthetic.md"
    payload = {"note": note, "reason": math, "suggestion": math, "evidence": []}
    registry, changes = {}, {}

    pid = proposal("revision", payload, registry, {note: math}, changes)

    meta, _ = frontmatter(changes[registry[pid]["path"]])
    assert meta["status"] == "pending"
    assert meta["suggestion"] == math


def test_consolidation_evidence_accepts_math_delimiters():
    math = r"\([f](x)\)"
    notes = {"Concepts/first.md": math, "Concepts/second.md": math}
    result = {
        "operation": "keep-separate",
        "canonical": None,
        "explanation": math,
        "distinctions": "Different assumptions require review.",
        "evidence": [{"note": note, "quote": math} for note in notes],
        "links": [],
    }
    members = [{"path": note, "existing": True} for note in notes]

    validate_suggestion(result, members, notes)


def merge_with_link(quote):
    target, other, source = "Concepts/first.md", "Concepts/second.md", "My Work/draft.md"
    notes = {
        target: "First\nA loop measured with delay.",
        other: "Second\nA loop limited to condition B.",
        source: "The draft applies the delayed loop.",
    }
    members = [
        {
            "path": target,
            "existing": True,
            "aliases": [],
            "variants": [{"title": "First", "body": "A loop measured with delay."}],
        },
        {
            "path": other,
            "existing": True,
            "aliases": [],
            "variants": [{"title": "Second", "body": "A loop limited to condition B."}],
        },
    ]
    result = {
        "operation": "merge",
        "canonical": {
            "path": target,
            "title": "First",
            "body": "A delayed loop; condition B stays explicit.",
            "aliases": ["Second"],
        },
        "explanation": "Requested merge.",
        "distinctions": "Condition B remains explicit.",
        "evidence": [
            {"note": target, "quote": "A loop measured with delay."},
            {"note": other, "quote": "A loop limited to condition B."},
        ],
        "links": [
            {
                "source": source,
                "target": target,
                "relationship": "application",
                "justification": "The draft applies it.",
                "evidence": [
                    {"note": source, "quote": "The draft applies the delayed loop."},
                    {"note": target, "quote": quote},
                ],
                "target_concept": None,
            }
        ],
    }
    return result, members, notes


@pytest.mark.parametrize(
    "quote",
    [
        "A delayed loop; condition B stays explicit.",  # The rewritten definition.
        "A loop measured with delay.",  # The definition before the merge.
    ],
)
def test_merged_link_may_quote_the_target_before_or_after_the_merge(quote):
    validate_suggestion(*merge_with_link(quote))


def test_merged_link_quotes_are_still_checked_and_failures_name_the_link():
    result, members, notes = merge_with_link("A loop limited to condition B.")
    # The other member's text is not the canonical note's text.
    with pytest.raises(VaultError, match="draft.md -> Concepts/first.md quotes text not found"):
        validate_suggestion(result, members, notes)
    result["links"][0]["evidence"].pop()
    with pytest.raises(VaultError, match="quotes nothing from Concepts/first.md"):
        validate_suggestion(result, members, notes)
