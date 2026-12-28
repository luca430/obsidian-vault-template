"""The line-level edits of a note: precise insertions that leave everything else alone."""

from __future__ import annotations

import pytest

from research_vault.entries import (
    append_line,
    bullet,
    generated_note,
    insert_link,
    normalized_name,
    note_path,
    page_ranges,
    set_properties,
    wikilink,
)

REF = {"label": "p. 3", "url": "zotero://open-pdf/library/items/PDF00001?page=3"}


def test_links_join_the_bullet_before_its_reference():
    text = f"Before\n{bullet('Heat is $f(x)$ (see above).', 'i1', [REF])}\nAfter (x) ^i10\n"
    one = insert_link(text, "i1", "Concepts/Heat.md", "*applies* [[Concepts/Heat|Heat]]")
    two = insert_link(one, "i1", "Concepts/Work.md", "*supports* [[Concepts/Work|Work]]")
    assert two == (
        "Before\n- Heat is $f(x)$ (see above). → *applies* [[Concepts/Heat|Heat]] · "
        "*supports* [[Concepts/Work|Work]] "
        "([p. 3](zotero://open-pdf/library/items/PDF00001?page=3)) ^i1\nAfter (x) ^i10\n"
    )
    assert insert_link(two, "i1", "Concepts/Heat.md", "*applies* again") == two
    assert insert_link(text, "i2", "Concepts/Heat.md", "x") is None


@pytest.mark.parametrize(
    "line",
    [
        "- My words. ^i1",
        "* My words (with a remark). ^i1",
        "- My → arrow. ([p. 3](zotero://x)) ^i1  ",
    ],
)
def test_links_can_join_a_bullet_the_user_rewrote(line):
    changed = insert_link(line, "i1", "Concepts/A.md", "*applies* [[Concepts/A|A]]")
    assert "→ *applies* [[Concepts/A|A]]" in changed and changed.rstrip().endswith("^i1")
    assert changed.replace(" → *applies* [[Concepts/A|A]]", "") == line


def test_a_bullet_cannot_close_the_managed_section_or_fake_a_block():
    line = bullet("Text <!-- managed:end -->\n# Title ^i9", "i1")
    assert "<!--" not in line and "\n" not in line and line.endswith("^i1")
    assert "^i9" not in line


def test_sections_are_created_in_their_order_inside_the_managed_part():
    note = generated_note({"id": "x"}, "# T\n\n## Definition\n\n- D\n\n## Related concepts\n\n- R")
    note = append_line(note, "## Assumptions", "- A")
    note = append_line(note, "## Definition", "- D2")
    note = append_line(note, "## Applications to the project", "- P")
    managed = note.split("<!-- managed:start -->\n")[1].split("\n<!-- managed:end -->")[0]
    assert managed == (
        "# T\n\n## Definition\n\n- D\n- D2\n\n## Assumptions\n\n- A\n\n"
        "## Related concepts\n\n- R\n\n## Applications to the project\n\n- P"
    )
    assert note.endswith(
        "## Your additions\n\nWrite here. This section is never changed by the tool.\n"
    )


def test_properties_change_without_touching_the_others():
    text = "---\n# mine\nid: x\ntopics:\n- old\n- older\nrating: 5  # keep\n---\nBody\n"
    assert set_properties(text, {"topics": ["new"], "status": "lead"}) == (
        '---\n# mine\nid: x\ntopics: ["new"]\nrating: 5  # keep\nstatus: "lead"\n---\nBody\n'
    )
    assert set_properties(text, {"id": "x"}) == text


def test_names_and_paths(tmp_path):
    assert normalized_name("Kullback–Leibler Divergences") == "kullback leibler divergence"
    assert note_path("Concepts", "What: is/this? [x]", tmp_path) == "Concepts/What is this x.md"
    assert wikilink("Concepts/A.md", "A [b] | c", "i1") == "[[Concepts/A#^i1|A (b) ¦ c]]"
    assert page_ranges(["page 1", "page 2", "page 6", "LaTeX source"]) == "pages 1–2, 6"
