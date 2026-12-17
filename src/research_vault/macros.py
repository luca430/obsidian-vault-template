"""A manuscript's own LaTeX macro definitions, and their expansion in generated math.

Summaries copy mathematics from the manuscript, where personal commands such as
\\R or \\norm{x} only render after the preamble defines them. Python reads the
definitions (never executing LaTeX) and rewrites generated prose so its math uses
standard commands that Obsidian's MathJax displays. Source quotes are not touched.
"""

from __future__ import annotations

import re

COMMENT = re.compile(r"(?<!\\)%[^\n]*")
DEFINITION = re.compile(
    r"\\(?:(newcommand|renewcommand|providecommand)\*?"
    r"|(DeclareMathOperator)(\*?)"
    r"|(DeclarePairedDelimiterX?)"
    r"|(def|gdef)|(let))(?![A-Za-z@])"
)
CONTROL = re.compile(r"\\(?:[A-Za-z@]+|.)", re.S)
CONTROL_WORD_END = re.compile(r"\\[A-Za-z@]+$")
PARAMETER = re.compile(r"#(#|[1-9])")
SIZES = {r"\big", r"\Big", r"\bigg", r"\Bigg"}
# Bounds runaway definitions such as \def\a{\a}; an unexpandable macro stays as written.
MAX_DEPTH = 16


def _space(text: str, i: int) -> int:
    while i < len(text) and text[i].isspace():
        i += 1
    return i


def _balanced(text: str, i: int, opening: str, closing: str) -> tuple[str, int] | None:
    """The content of a group starting at text[i], skipping escaped characters."""
    if i >= len(text) or text[i] != opening:
        return None
    depth, j = 0, i
    while j < len(text):
        c = text[j]
        if c == "\\":
            j += 2
            continue
        if c == "{" and opening != "{":
            inner = _balanced(text, j, "{", "}")
            if inner is None:
                return None
            j = inner[1]
            continue
        if c == opening:
            depth += 1
        elif c == closing:
            depth -= 1
            if depth == 0:
                return text[i + 1 : j], j + 1
        j += 1
    return None


def _group(text: str, i: int) -> tuple[str, int] | None:
    return _balanced(text, _space(text, i), "{", "}")


def _optional(text: str, i: int) -> tuple[str, int] | None:
    return _balanced(text, _space(text, i), "[", "]")


def _token(text: str, i: int) -> tuple[str, int] | None:
    """One TeX argument: a braced group's content, a control sequence or a character."""
    i = _space(text, i)
    if i >= len(text):
        return None
    group = _balanced(text, i, "{", "}")
    if group:
        return group
    if text[i] == "\\":
        match = CONTROL.match(text, i)
        return match.group(), match.end()
    return None if text[i] == "}" else (text[i], i + 1)


def _name(text: str, i: int) -> tuple[str, int] | None:
    """A defined command: \\name, or {\\name} as \\newcommand allows."""
    token = _token(text, i)
    if token and CONTROL.fullmatch(token[0].strip()):
        return token[0].strip(), token[1]
    return None


def _count(text: str, i: int) -> tuple[int, int]:
    option = _optional(text, i)
    if option and option[0].strip().isdigit():
        return int(option[0]), option[1]
    return 0, i


def _parse(text: str, match: re.Match) -> tuple[str, dict, bool, int] | None:
    """One definition at match: (name, macro, provide_only, end), or None if unsupported."""
    command, operator, star, paired, define, let = match.groups()
    name = _name(text, match.end())
    if not name:
        return None
    name, i = name
    if command:
        count, i = _count(text, i)
        default = None
        option = _optional(text, i) if count else None
        if option:
            default, i = option
        body = _group(text, i)
        if not body:
            return None
        macro = {"parameters": count, "default": default, "replacement": body[0]}
        return name, macro, command == "providecommand", body[1]
    if operator:
        body = _group(text, i)
        if not body:
            return None
        replacement = f"\\operatorname{star}{{{body[0]}}}"
        return name, {"parameters": 0, "default": None, "replacement": replacement}, False, body[1]
    if paired:
        count, i = _count(text, i) if paired.endswith("X") else (1, i)
        left = _group(text, i)
        right = left and _group(text, left[1])
        body = right and (_group(text, right[1]) if paired.endswith("X") else ("#1", right[1]))
        if not body:
            return None
        macro = {
            "parameters": count,
            "default": None,
            "replacement": body[0],
            "delimiters": [left[0].strip(), right[0].strip()],
        }
        return name, macro, False, body[1]
    if define:
        params = re.match(r"(?:#[1-9])*", text[i:])[0]
        if params != "".join(f"#{n}" for n in range(1, len(params) // 2 + 1)):
            return None  # Delimited \def parameters are not supported.
        body = _group(text, i + len(params))
        if not body:
            return None
        macro = {"parameters": len(params) // 2, "default": None, "replacement": body[0]}
        return name, macro, False, body[1]
    if let:
        i = _space(text, i)
        if text.startswith("=", i):
            i += 1
        target = CONTROL.match(text, _space(text, i))
        if not target:
            return None
        return (
            name,
            {"parameters": 0, "default": None, "replacement": target.group()},
            False,
            target.end(),
        )
    return None


def definitions(text: str, known: dict | None = None) -> dict[str, dict]:
    """Macro definitions in LaTeX source, in order; later definitions take precedence."""
    macros = dict(known or {})
    text = COMMENT.sub("", text)
    i = 0
    while match := DEFINITION.search(text, i):
        parsed = _parse(text, match)
        if parsed is None:
            i = match.end()
            continue
        name, macro, provide_only, i = parsed
        if not (provide_only and name in macros):
            macros[name] = macro
    return macros


def _join(parts: list[str], piece: str) -> None:
    """Append piece so that a preceding control word does not absorb its letters."""
    if parts and piece[:1].isalpha() and CONTROL_WORD_END.search(parts[-1]):
        parts.append(" ")
    parts.append(piece)


def _invoke(macro: dict, text: str, i: int) -> tuple[str, int] | None:
    """The replacement text for one use of macro whose name ends at text[i]."""
    star = size = None
    args = []
    remaining = macro["parameters"]
    if "delimiters" in macro:
        j = _space(text, i)
        if text.startswith("*", j):
            star, i = True, j + 1
        option = _optional(text, i)
        if option:
            size, i = option[0].strip(), option[1]
    elif macro["default"] is not None:
        option = _optional(text, i)
        args.append(option[0] if option else macro["default"])
        i = option[1] if option else i
        remaining -= 1
    for _ in range(remaining):
        token = _token(text, i)
        if token is None:
            return None
        args.append(token[0])
        i = token[1]
    body = macro["replacement"]
    if "delimiters" in macro:
        body = body.replace(r"\delimsize", r"\middle" if star else (size or ""))
    body = PARAMETER.sub(lambda m: "#" if m[1] == "#" else args[int(m[1]) - 1], body)
    if "delimiters" in macro:
        left, right = macro["delimiters"]
        if star:
            left, right = rf"\left{left}", rf"\right{right}"
        elif size in SIZES:
            left, right = rf"{size}l{left}", rf"{size}r{right}"
        elif size:
            left, right = size + left, size + right
        parts: list[str] = []
        for piece in (left, " " + body.strip() + " ", right):
            _join(parts, piece)
        body = "".join(parts)
    return body, i


def expand(text: str, macros: dict[str, dict], depth: int = 0) -> str:
    """Replace defined macros in mathematical text with their definitions."""
    if not macros or depth > MAX_DEPTH:
        return text
    parts: list[str] = []
    i = 0
    while match := CONTROL.search(text, i):
        parts.append(text[i : match.start()])
        macro = macros.get(match.group())
        invoked = macro and _invoke(macro, text, match.end())
        if not invoked:
            parts.append(match.group())
            i = match.end()
            continue
        replacement, i = invoked
        _join(parts, expand(replacement, macros, depth + 1))
        # TeX drops spaces after a control word; keep them as written, but separate letters.
        if i < len(text) and text[i].isalpha() and CONTROL_WORD_END.search(parts[-1]):
            parts.append(" ")
    parts.append(text[i:])
    return "".join(parts)


def math_spans(text: str):
    """(start, end, inner_start, inner_end) of each paired $, $$, \\( or \\[ span."""
    closers = {"$": "$", "$$": "$$", r"\(": r"\)", r"\[": r"\]"}
    opening = None
    start = 0
    line_end = len(text)
    for match in re.finditer(r"\${1,2}|\\[()[\]]", text):
        # An even number of preceding backslashes leaves the delimiter unescaped.
        escape_start = match.start()
        while escape_start > 0 and text[escape_start - 1] == "\\":
            escape_start -= 1
        if (match.start() - escape_start) % 2:
            continue
        delimiter = match.group()
        if opening == "$" and match.start() >= line_end:
            opening = None  # Inline math cannot consume later paragraphs.
        if opening is not None:
            if delimiter == closers[opening]:
                yield start, match.end(), start + len(opening), match.start()
                opening = None
            continue
        if delimiter in closers:
            opening = delimiter
            start = match.start()
            line_end = text.find("\n", start)
            if line_end < 0:
                line_end = len(text)


def expand_math(text: str, macros: dict[str, dict]) -> str:
    """Expand macros only inside math spans; prose and its other commands stay as written."""
    if not macros:
        return text
    parts = []
    cursor = 0
    for _, end, inner_start, inner_end in math_spans(text):
        parts.extend((text[cursor:inner_start], expand(text[inner_start:inner_end], macros)))
        cursor = inner_end
    parts.append(text[cursor:])
    return "".join(parts)


def expand_summary(result: dict, macros: dict[str, dict]) -> dict:
    """Generated prose in standard LaTeX; evidence quotes remain verbatim source text."""
    if not macros:
        return result
    return {
        **result,
        "title": expand_math(result["title"], macros),
        "summary": expand_math(result["summary"], macros),
        "claims": [
            {
                **claim,
                "statement": expand_math(claim["statement"], macros),
                "uncertainty": expand_math(claim["uncertainty"], macros),
            }
            for claim in result.get("claims", [])
        ],
    }
