from __future__ import annotations

import pytest
import yaml

from research_vault.agents import _without_math
from research_vault.macros import definitions, expand, expand_math, expand_summary

PREAMBLE = r"""
\newcommand{\R}{\mathbb{R}}
\newcommand\dd{\mathrm{d}} % unbraced name
\newcommand{\pair}[2]{(#1, #2)}
\newcommand{\vect}[2][n]{#2_{1..#1}}
\providecommand{\R}{\mathbf{R}}
\renewcommand{\dd}{\mathrm{d}}
\DeclareMathOperator{\Var}{Var}
\DeclareMathOperator*{\argmax}{arg\,max}
\DeclarePairedDelimiter{\norm}{\lVert}{\rVert}
\DeclarePairedDelimiterX{\ip}[2]{\langle}{\rangle}{#1 \delimsize\vert #2}
\def\E{\mathbb{E}}
\def\sq#1{#1^2}
\let\eps=\varepsilon
\def\loop{\loop}
\def\delimited#1.{#1}
\newcommand{\comment}[1]{\textcolor{red}{#1}}
% \newcommand{\hidden}{commented out}
"""


def test_definitions_cover_common_preamble_commands():
    macros = definitions(PREAMBLE)
    assert macros[r"\R"]["replacement"] == r"\mathbb{R}"  # \providecommand keeps it
    assert macros[r"\pair"]["parameters"] == 2
    assert macros[r"\vect"]["default"] == "n"
    assert macros[r"\argmax"]["replacement"] == r"\operatorname*{arg\,max}"
    assert macros[r"\norm"]["delimiters"] == [r"\lVert", r"\rVert"]
    assert macros[r"\sq"]["parameters"] == 1
    assert macros[r"\eps"]["replacement"] == r"\varepsilon"
    assert r"\hidden" not in macros and r"\delimited" not in macros


@pytest.mark.parametrize(
    ("source", "expected"),
    [
        (r"x \in \R^n", r"x \in \mathbb{R}^n"),
        (r"\E[\dd X]", r"\mathbb{E}[\mathrm{d} X]"),
        (r"\pair{a}{\R}", r"(a, \mathbb{R})"),
        (r"\pair ab", r"(a, b)"),
        (r"\vect{x}", r"x_{1..n}"),
        (r"\vect[k]{x}", r"x_{1..k}"),
        (r"\Var X + \argmax_t f", r"\operatorname{Var} X + \operatorname*{arg\,max}_t f"),
        (r"\norm{f}_{\R}", r"\lVert f \rVert_{\mathbb{R}}"),
        (r"\norm*{\frac{a}{b}}", r"\left\lVert \frac{a}{b} \right\rVert"),
        (r"\norm[\big]{x}", r"\bigl\lVert x \bigr\rVert"),
        (r"\ip{f}{g}", r"\langle f \vert g \rangle"),
        (r"\ip*{f}{g}", r"\left\langle f \middle\vert g \right\rangle"),
        (r"\sq{\eps}", r"\varepsilon^2"),
        (r"\eps x", r"\varepsilon x"),
        (r"\Ralpha \frac{1}{2}", r"\Ralpha \frac{1}{2}"),  # Undefined commands stay.
        (r"\loop", r"\loop"),  # Self-reference stops at the depth limit.
        (r"\pair{a}", r"\pair{a}"),  # A missing argument leaves the use as written.
    ],
)
def test_expand_produces_standard_latex(source, expected):
    assert expand(source, definitions(PREAMBLE)) == expected


def test_expansion_is_limited_to_math_and_generated_fields():
    macros = definitions(PREAMBLE)
    text = r"Prose \comment{kept} and \R outside; $\norm{x}$, $$\E X$$ and \(\R\)."
    assert expand_math(text, macros) == (
        r"Prose \comment{kept} and \R outside; $\lVert x \rVert$, $$\mathbb{E} X$$ "
        r"and \(\mathbb{R}\)."
    )
    assert expand_math(r"Cost \$5 and \$\R\$", macros) == r"Cost \$5 and \$\R\$"
    result = {
        "title": r"Norms on $\R$",
        "summary": r"## Results\nThe bound $\norm{x} \le 1$.",
        "evidence": [{"source": "a.tex", "locator": "LaTeX source", "quote": r"$\norm{x}$"}],
        "claims": [
            {
                "statement": r"$\Var X \ge 0$",
                "evidence": [{"source": "a.tex", "locator": "LaTeX source", "quote": r"\R"}],
                "uncertainty": r"Only for $\E X^2 < \infty$.",
            }
        ],
    }
    expanded = expand_summary(result, macros)
    assert expanded["title"] == r"Norms on $\mathbb{R}$"
    assert r"$\lVert x \rVert \le 1$" in expanded["summary"]
    assert expanded["claims"][0]["statement"] == r"$\operatorname{Var} X \ge 0$"
    assert expanded["claims"][0]["uncertainty"] == r"Only for $\mathbb{E} X^2 < \infty$."
    assert expanded["evidence"] == result["evidence"]
    assert expanded["claims"][0]["evidence"] == result["claims"][0]["evidence"]
    assert expand_summary(result, {}) is result


def test_link_check_still_masks_math_spans():
    assert _without_math(r"See $[f](x)$ and \[[a](b)\] then [x](y)") == "See   and   then [x](y)"
    assert _without_math("Price $5\n\nand [x](y)$") == "Price $5\n\nand [x](y)$"


def test_chapter_registered_alone_is_summarized_with_standard_latex(vault):
    root, source, _, agent, pipeline = vault
    preamble = source / "preamble.tex"
    preamble.write_text(PREAMBLE, encoding="utf-8")
    chapter = source / "geometry.tex"
    chapter.write_text(
        "\\section{Geometry}\nThe norm $\\norm{v}_{\\R}$ is finite.\n", encoding="utf-8"
    )
    fake = agent.run

    def run(role, payload):
        result = fake(role, payload)
        if role == "manuscript":
            result["summary"] = "## Geometry\nThe chapter bounds $\\norm{v}_{\\R}$."
            result["claims"][0]["statement"] = "$\\norm{v}_{\\R} < \\infty$."
        return result

    agent.run = run
    work = {
        "id": "geometry",
        "title": "Geometry",
        "document_type": "chapter",
        "status": "draft",
        "source_type": "latex",
        "source_path": str(chapter),
        "macros_path": str(preamble),
    }
    (root / "works.yaml").write_text(yaml.safe_dump({"works": [work]}))
    assert pipeline.sync()["complete"]
    payload = next(p for role, p in agent.calls if role == "manuscript")
    assert payload["latex_macros"][r"\norm"]["delimiters"] == [r"\lVert", r"\rVert"]
    # The preamble supplies definitions only; it is not a processed page needing evidence.
    assert {p["source"] for p in payload["pages"]} == {str(chapter)}
    note = (root / "My Work/geometry.md").read_text()
    assert r"The chapter bounds $\lVert v \rVert_{\mathbb{R}}$." in note
    assert r"- $\lVert v \rVert_{\mathbb{R}} < \infty$." in note
    # Evidence quotes keep the manuscript's own commands verbatim.
    assert r"The norm $\norm{v}_{\R}$ is finite." in note
    state = pipeline.state()["works"]["geometry"]
    assert str(preamble) in state["files"]
    preamble.write_text(PREAMBLE + "\\newcommand{\\Q}{\\mathbb{Q}}\n", encoding="utf-8")
    pipeline.sync()
    assert pipeline.state()["works"]["geometry"]["source_changed"] is True
