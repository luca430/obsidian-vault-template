"""Text-only section/paragraph boundaries, math-aware cuts and explicit context windows."""

from __future__ import annotations

import re

HEADING = re.compile(
    r"(?m)^(?:[ \t]*\\(?:part|chapter|(?:sub)*section)\*?(?:\[[^\n\]]*\])?\{[^\n}]+\}|#{1,6} [^\n]+|"
    r"(?:\d+(?:\.\d+)*\.?\s+)[A-Z][^\n]{1,100}|"
    r"(?:Abstract|Introduction|Methods|Methodology|Results|Discussion|Conclusions?|"
    r"Assumptions|Definitions|Limitations|Appendix)[^\n]{0,80})$"
)
MAJOR_LATEX = re.compile(r"(?m)^[ \t]*\\(part|chapter|section)\*?(?:\[[^\n\]]*\])?\{([^\n{}]+)\}")
MAJOR_TEXT = re.compile(
    r"(?m)^[ \t]*(?:(?P<chapter>(?i:part|chapter)[ \t]+(?:\d+|[IVXLCDM]+)\b[^\n]{0,100})|"
    r"(?P<numbered>\d+(?P<second>\.\d+)?[.)]?[ \t]+[A-Z][^\n]{0,100})|"
    r"(?P<common>(?i:abstract|introduction|background|methods?|methodology|results|"
    r"discussion|conclusions?|limitations|appendix)(?:[ \t]+[A-Z0-9]+)?))[ \t]*$"
)
MATH = re.compile(
    r"\$\$.*?\$\$|\\\[.*?\\\]|\\begin\{(equation\*?|align\*?|gather\*?)\}.*?\\end\{\1\}|(?<!\$)\$(?!\$).*?(?<!\$)\$(?!\$)",
    re.S,
)


def outline(pages):
    """Extract heading hints from text, without changing original evidence records."""
    resolved = [p for p in pages if p["locator"] == "resolved LaTeX"]
    if resolved:
        pages = resolved
    latex_divisions = [
        (p, kind, title) for p in pages for kind, title in MAJOR_LATEX.findall(p["text"])
    ]
    if latex_divisions:
        order = [
            kind
            for kind in ("part", "chapter", "section")
            if any(division[1] == kind for division in latex_divisions)
        ]
        return [
            {
                "source": p["source"],
                "locator": p["locator"],
                "level": order.index(kind) + 1,
                "heading": title,
            }
            for p, kind, title in latex_divisions
            if kind in order[:2]
        ]
    divisions = [(p, m) for p in pages for m in MAJOR_TEXT.finditer(p["text"])]
    has_chapters = any(m["chapter"] for _, m in divisions)
    return [
        {
            "source": p["source"],
            "locator": p["locator"],
            "level": 2 if has_chapters and not m["chapter"] else 1,
            "heading": m[0].strip(),
        }
        for p, m in divisions
        if has_chapters or not m["second"]
    ]


def sections(record):
    text = record["text"]
    headings = list(HEADING.finditer(text))
    starts = sorted({0, *[m.start() for m in headings]})
    titles = {m.start(): m.group().strip() for m in headings}
    for i, start in enumerate(starts):
        end = starts[i + 1] if i + 1 < len(starts) else len(text)
        yield start, end, titles.get(start, record.get("section", "unidentified section"))


def section_chunks(records, chars, context_chars=0):
    for record in records:
        text = record["text"]
        spans = [(m.start(), m.end()) for m in MATH.finditer(text)]
        for begin, finish, section in sections(record):
            cursor = begin
            while cursor < finish or (not text and cursor == 0):
                end = min(cursor + chars, finish)
                warnings = list(record.get("extraction_warnings", []))
                if end < finish:
                    # Prefer a paragraph boundary without throwing away whitespace.
                    boundary = text.rfind("\n\n", cursor + max(1, chars // 3), end)
                    if boundary >= 0:
                        end = boundary + 2
                    for a, b in spans:
                        if a < end < b:
                            if a > cursor:
                                end = a
                            elif b - cursor <= chars:
                                end = b
                            else:
                                warnings.append(
                                    "Mathematical expression exceeds the chunk budget; split text is uncertain, consult the original source."
                                )
                            break
                end = max(cursor + 1, end) if finish > cursor else finish
                chunk = {
                    **record,
                    "text": text[cursor:end],
                    "character_offset": cursor,
                    "section": section,
                    "extraction_warnings": warnings,
                }
                if context_chars:
                    chunk.update(
                        context_before=text[max(begin, cursor - context_chars) : cursor],
                        context_after=text[end : min(finish, end + context_chars)],
                    )
                yield chunk
                if end >= finish:
                    break
                cursor = end
