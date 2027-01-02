from copy import deepcopy

import pytest

from research_vault.agents import no_edges, validate_output, validate_reading
from research_vault.storage import VaultError


def reading(text, *evidence, gist="A synthetic definition."):
    return {
        "title": "Synthetic reading",
        "gist": gist,
        "ideas": [{"text": text, "core": True, "concepts": [], "evidence": list(evidence)}],
        "questions": [],
    }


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
def test_readings_allow_function_application_in_math(role, math):
    evidence = {"source": "SYNTH001", "locator": "page 1", "quote": math}
    result = reading(math, evidence, gist=f"The source defines {math}.")
    original = deepcopy(result)

    assert validate_output(role, result) == original
    assert result == original


@pytest.mark.parametrize("role", ["literature", "manuscript"])
def test_verbatim_quotes_with_link_like_notation_are_shown_literally(role):
    # A measure in a LaTeX equation environment, outside $...$ delimiters.
    source = "\\begin{equation}\n  C := \\int_X [P'-P](\\dd x) [[a]] <!-- x -->\n\\end{equation}"
    result = reading("Defined.", {"source": "SYNTH001", "locator": "page 1", "quote": source})
    validate_output(role, result)
    quote = result["ideas"][0]["evidence"][0]["quote"]
    assert "&#93;(" in quote and "[&#91;" in quote and "&lt;!--" in quote
    no_edges(quote)
    assert validate_output(role, deepcopy(result)) == result  # Cached replays are stable.
    pages = [{"source": "SYNTH001", "locator": "page 1", "text": source}]
    assert validate_reading(result, pages) == []  # The quote still matches its source.
    with pytest.raises(VaultError, match="links or reserved"):
        validate_output(role, {**result, "gist": "[note](Concepts/note.md)"})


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
    evidence = {
        "source": "SYNTH001",
        "locator": "page 1",
        "quote": "have been explored in specific systems; flow.",
    }
    assert validate_reading(reading("Explored.", evidence), pages) == []
    different = {**evidence, "quote": "have been explored in general systems"}
    assert validate_reading(reading("Explored.", different), pages)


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
    link = {"source": "i1", "target": "I1", "relation": "applies", "explanation": opener}
    result = {
        "links": [
            link,
            {**link, "explanation": "[note](Concepts/note.md)"},
            {**link, "explanation": closer},
        ]
    }
    with pytest.raises(VaultError, match="links or reserved"):
        validate_output("linking", result)


def test_decoded_frontmatter_is_rejected_in_nested_output():
    result = {"assignments": [{"name": "work", "concept": "---\nkind: concept\n---"}]}
    with pytest.raises(VaultError, match="links or reserved"):
        validate_output("vocabulary", result)
