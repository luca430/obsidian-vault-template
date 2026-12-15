"""Managed Markdown sections leave user additions byte-for-byte intact."""

from __future__ import annotations

import json
import posixpath
import re
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import unquote, urlsplit

import yaml

from .agents import no_edges
from .scientific import math_markdown
from .sources import coverage_error, usable_pages
from .storage import VaultError, VaultFiles, frontmatter, markdown, replace_section

FOLDERS = ("Literature", "My Work", "My Notes", "Concepts")
WIKILINK = re.compile(r"!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]")


def valid_note(name: str) -> bool:
    parts = Path(name).parts
    return (
        len(parts) >= 2
        and parts[0] in FOLDERS
        and name.endswith(".md")
        and not any(c in name for c in "\\[]|#\n\r")
        and ".." not in parts
    )


def read_notes(root: Path) -> dict[str, str]:
    notes, files = {}, VaultFiles(root)
    for folder in FOLDERS:
        for p in sorted(files.glob(folder, "*.md")):
            name = p.relative_to(root).as_posix()
            if not valid_note(name):
                raise VaultError(f"Unsupported note path: {name}")
            path = files.path(name)
            if path is None:
                raise VaultError(f"Note disappeared while reading: {name}")
            notes[name] = path.read_text(encoding="utf-8")
    return notes


def reviewer_text(content: str) -> None:
    """Checks summary text the user edited in a review file before approving it.

    Links the user typed are theirs to keep, unlike links in agent output. Comment
    markers and a leading frontmatter fence would break the note's managed section.
    """
    if not content.strip() or "<!--" in content or content.startswith("---"):
        raise VaultError(
            "The edited summary is empty or contains '<!--' or a leading '---'; "
            "remove them from the draft in the review file"
        )


def checked_content(content: str, edited: bool) -> None:
    if edited:
        reviewer_text(content)
    else:
        no_edges(content)


def new_note(
    identity: str, kind: str, title: str, content: str, *, edited: bool = False, **meta
) -> str:
    no_edges(title)
    checked_content(content, edited)
    return markdown(
        {"id": identity, "generated": True, "kind": kind, **meta},
        f"<!-- managed:start -->\n# {title}\n\n{(math_markdown(content) if kind == 'concept' else content).rstrip()}\n<!-- managed:end -->\n\n"
        "## Approved conceptual relationships\n\n<!-- links:start -->\n<!-- links:end -->\n\n"
        "## Your additions\n\nWrite here. This section is preserved by synchronization.\n",
    )


def update_note(
    old: str | None,
    identity: str,
    kind: str,
    title: str,
    content: str,
    *,
    edited: bool = False,
    **meta,
) -> str:
    """Write a generated note's managed section; edited marks text the user wrote."""
    if old is None:
        return new_note(identity, kind, title, content, edited=edited, **meta)
    head, _ = frontmatter(old)
    if head.get("id") != identity or head.get("generated") is not True or head.get("kind") != kind:
        raise VaultError("Refusing to overwrite a note with mismatched ownership or identity")
    checked_content(content, edited)
    no_edges(title)
    return replace_section(
        old, "managed", f"# {title}\n\n{math_markdown(content) if kind == 'concept' else content}"
    )


def bibliography(text, key, metadata, library="users/0"):
    """Zotero supplies attribution; no agent guesses bibliographic fields."""
    data = metadata.get("data", {})

    def plain(value):
        return (
            str(value)
            .replace("\n", " ")
            .replace("\r", " ")
            .translate(str.maketrans({"[": "［", "]": "］", "<": "＜", ">": "＞"}))
        )

    title = plain(data.get("title") or key)
    authors = [
        plain(c.get("name") or " ".join(filter(None, [c.get("firstName"), c.get("lastName")])))
        for c in data.get("creators", [])
        if c.get("creatorType") == "author"
    ]
    year = re.search(r"\b\d{4}\b", str(data.get("date", "")))
    fields = [
        ("Authors", "; ".join(authors)),
        ("Year", year[0] if year else ""),
        ("Journal", data.get("publicationTitle")),
        ("DOI", data.get("DOI")),
    ]
    uri = (
        f"zotero://select/groups/{library.split('/')[1]}/items/{key}"
        if library.startswith("groups/")
        else f"zotero://select/library/items/{key}"
    )
    block = (
        "<!-- bibliography:start -->\n"
        + "\n\n".join(
            f"{label}: {plain(value)}" for label, value in [*fields, ("Zotero", uri)] if value
        )
        + "\n<!-- bibliography:end -->"
    )
    # Validate ownership before touching existing managed content.
    replace_section(text, "managed", "")
    start, end = text.index("<!-- managed:start -->"), text.index("<!-- managed:end -->")
    managed = text[start + len("<!-- managed:start -->") : end].strip()
    managed = re.sub(r"^# [^\n]*\n?", "", managed, count=1).lstrip()
    managed = re.sub(
        r"<!-- bibliography:start -->.*?<!-- bibliography:end -->\s*", "", managed, flags=re.S
    )
    return replace_section(text, "managed", f"# {title}\n\n{block}\n\n{managed}")


def set_analysis(text, value):
    """Set or remove the Python-owned analysis property, preserving other frontmatter bytes."""
    meta, _ = frontmatter(text)
    if meta.get("analysis") == value or (value is None and "analysis" not in meta):
        return text
    head, tail = text[4:].split("\n---\n", 1)
    node = yaml.compose(head)
    matches = [(key, item) for key, item in node.value if key.value == "analysis"]
    if len(matches) > 1:
        raise VaultError("Ambiguous duplicate analysis fields")
    if matches:
        key, item = matches[0]
        start = head.rfind("\n", 0, key.start_mark.index) + 1
        end = head.find("\n", item.end_mark.index)
        end = len(head) if end < 0 else end + 1
        head = head[:start] + head[end:]
        head = head.rstrip("\n")
    if value is not None:
        head += "\nanalysis: " + json.dumps(value, ensure_ascii=False)
    return "---\n" + head + "\n---\n" + tail


def append_aliases(text, additions):
    """Change only the alias value, preserving other frontmatter bytes and comments."""
    meta, _ = frontmatter(text)
    aliases = meta.get("aliases") or []
    if isinstance(aliases, str):
        aliases = [aliases]
    if not isinstance(aliases, list) or not all(isinstance(a, str) for a in aliases):
        raise VaultError("Note aliases must be text or a list of strings")
    additions = [a for a in dict.fromkeys(additions) if a not in aliases]
    if not additions:
        return text
    head, tail = text[4:].split("\n---\n", 1)
    node = yaml.compose(head)
    matches = [value for key, value in node.value if key.value == "aliases"]
    if len(matches) > 1:
        raise VaultError("Ambiguous duplicate aliases fields")
    encoded = [json.dumps(a, ensure_ascii=False) for a in additions]
    if not matches:
        head += "\naliases: " + json.dumps([*aliases, *additions], ensure_ascii=False)
    else:
        value = matches[0]
        if isinstance(value, yaml.SequenceNode) and value.flow_style:
            index = value.value[-1].end_mark.index if value.value else value.start_mark.index + 1
            head = head[:index] + (", " if value.value else "") + ", ".join(encoded) + head[index:]
        elif isinstance(value, yaml.SequenceNode):
            index = value.end_mark.index
            indent = value.start_mark.column
            insertion = ("\n" if index and head[index - 1] != "\n" else "") + "".join(
                " " * indent + "- " + a + "\n" for a in encoded
            )
            head = head[:index] + insertion + head[index:]
        else:
            head = (
                head[: value.start_mark.index]
                + json.dumps([*aliases, *additions], ensure_ascii=False)
                + head[value.end_mark.index :]
            )
    return "---\n" + head + "\n---\n" + tail


def summary_content(result: dict, sources: list[dict], metadata: dict) -> str:
    issue = coverage_error(sources)
    text = (
        (
            "Processing coverage: partial. Unprocessed pages were not read. " + issue + "\n\n"
            if issue
            else ""
        )
        + math_markdown(result["summary"])
        + "\n\nProcessing limitation: PDF processing supplies text only. "
        + (
            "OCR was used on the pages listed below; recognition is unverified. "
            if any(p.get("extraction_status") == "ocr" for p in sources)
            else "No usable OCR text was obtained. "
        )
        + "No figure/image understanding was performed; non-text mathematics was not interpreted."
        + "\n\n### Processed sources\n\n"
    )
    listed = []
    for source in usable_pages(sources):
        method = source.get("extraction_status")
        detail = (
            f" ({method}{'; incomplete text' if source.get('incomplete') else ''})"
            if method
            else ""
        )
        listed.append(f"- {source['source']} — {source['locator']}{detail}\n")
    # Section records of one page are listed once.
    text += "".join(dict.fromkeys(listed))
    unprocessed = [s for s in sources if s.get("extraction_status") == "unprocessed"]
    if unprocessed:
        text += "\n### Unprocessed pages (not read)\n\n"
        for source in unprocessed:
            text += f"- {source['source']} — {source['locator']}: {source['reason']}\n"
    text += "\n### Evidence\n\n"
    for evidence in result["evidence"]:
        text += f"- {evidence['source']}, {evidence['locator']}: {evidence['quote']}\n"
    text += "\n### Attributed scientific statements\n\n"
    for claim in result.get("claims", []):
        refs = "; ".join(f"{e['source']}, {e['locator']}" for e in claim["evidence"])
        text += (
            f"- {math_markdown(claim['statement'])} ({refs}). Uncertainty: {claim['uncertainty']}\n"
        )
    warnings = sorted(
        {
            f"{p['source']}, {p['locator']}: {warning}"
            for p in sources
            for warning in p.get("extraction_warnings", [])
        }
    )
    if warnings:
        text += "\n### Extraction uncertainty\n\n" + "\n".join("- " + w for w in warnings) + "\n"
    # Bibliography is metadata, never an inferred relationship.
    import json

    text += (
        "\n### Source metadata (attribution only)\n\n```json\n"
        + json.dumps(metadata, ensure_ascii=False, indent=2)
        + "\n```\n"
    )
    no_edges(text)
    return text


def resolve_link(raw: str, source: str, notes: dict[str, str]) -> str | None:
    raw = raw.removesuffix(".md")
    direct = raw + ".md"
    if direct in notes:
        return direct
    relative = posixpath.normpath((Path(source).parent / (raw + ".md")).as_posix())
    if relative in notes:
        return relative
    matches = [n for n in notes if Path(n).stem == raw]
    if not matches:
        for name, text in notes.items():
            if not text.startswith("---\n"):
                continue
            aliases = frontmatter(text)[0].get("aliases") or []
            if isinstance(aliases, str):
                aliases = [aliases]
            if raw in aliases:
                matches.append(name)
    return matches[0] if len(matches) == 1 else None


@dataclass(frozen=True)
class Reference:
    start: int
    end: int
    raw: str
    target: str | None


MARKDOWN_LINK = re.compile(
    r'!?\[[^\]\n]*\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+["\'][^"\']*["\'])?\s*\)'
)


FENCE_OPEN = re.compile(r" {0,3}(`{3,}|~{3,})")
INLINE_CODE = re.compile(r"(?<!`)(`+)(?!`)((?:(?!\n[ \t]*\n).)+?)(?<!`)\1(?!`)", re.S)
DISPLAY_MATH = re.compile(r"(?<!\\)\$\$.*?(?<!\\)\$\$", re.S)
# Inline math as Obsidian renders it: no space just inside either dollar, no digit
# right after the closing one, and never across a blank line.
INLINE_MATH = re.compile(
    r"(?<![\\$])\$(?![\s$])(?:[^$\\\n]|\\.|\n(?![ \t]*\n))+?(?<!\s)(?<!\\)\$(?!\d)"
)


def _blank(text: str, start: int, end: int) -> str:
    """Spaces over text[start:end], keeping newlines, so every offset stays put."""
    return text[:start] + re.sub(r"[^\n]", " ", text[start:end]) + text[end:]


def link_scope(text: str) -> str:
    """The text with code and math blanked out: brackets there are not links.

    A formula such as $[P'-P](\\mathrm{d}x)$ or $[[0,1]]$ only looks like a link.
    """
    lines, fence, start, offset = text.splitlines(keepends=True), None, 0, 0
    spans = []
    for line in lines:
        stripped = line.rstrip("\r\n")
        if fence is None:
            opened = FENCE_OPEN.match(stripped)
            if opened and not (opened[1][0] == "`" and "`" in stripped[opened.end() :]):
                fence, start = opened[1], offset
        elif re.fullmatch(r" {0,3}" + re.escape(fence[0]) + "{%d,}[ \t]*" % len(fence), stripped):
            spans.append((start, offset + len(line)))
            fence = None
        offset += len(line)
    if fence is not None:
        spans.append((start, len(text)))  # An unclosed fence runs to the end.
    for span in spans:
        text = _blank(text, *span)
    for pattern in (INLINE_CODE, DISPLAY_MATH, INLINE_MATH):
        for match in list(pattern.finditer(text)):
            text = _blank(text, match.start(), match.end())
    return text


def references(text: str, source: str, notes: dict[str, str]) -> list[Reference]:
    text = link_scope(text)
    output = [
        Reference(m.start(), m.end(), m.group(1), resolve_link(m.group(1), source, notes))
        for m in WIKILINK.finditer(text)
    ]
    for match in MARKDOWN_LINK.finditer(text):
        raw = unquote(match.group(1) or match.group(2))
        parsed = urlsplit(raw)
        if parsed.scheme or parsed.netloc or not parsed.path:
            continue  # External attribution and same-page anchors are not note edges.
        path = parsed.path
        direct = path.removeprefix("/")
        relative = posixpath.normpath((Path(source).parent / path).as_posix())
        target = next((n for n in (relative, direct) if n in notes), None)
        if target is None and not path.endswith(".md"):
            target = resolve_link(path, source, notes)
        output.append(Reference(match.start(), match.end(), raw, target))
    return sorted(output, key=lambda r: r.start)


def impact(target: str, notes: dict[str, str]) -> dict:
    incoming, outgoing = [], []
    for name, text in notes.items():
        for ref in references(text, name, notes):
            if ref.target == target:
                incoming.append(name)
            if name == target:
                outgoing.append(ref.target or ref.raw)
    return {
        "incoming": sorted(set(incoming)),
        "outgoing": sorted(set(outgoing)),
        "affected": sorted(set(incoming + outgoing)),
        "consequences": "Generated support may disappear; user notes require separate revision approval. Scientific claims need reassessment.",
    }


def orphans(notes: dict[str, str]) -> set[str]:
    """Notes with no resolved link in either direction."""
    connected = set()
    for name, text in notes.items():
        for ref in references(text, name, notes):
            if ref.target is not None:
                connected.update((name, ref.target))
    return set(notes) - connected


# Reason of a broken-link revision; the review window locates the link from it.
BROKEN_LINK = "Broken or ambiguous link: "


def diagnostics(
    notes: dict[str, str], considered: set[str] | frozenset = frozenset()
) -> list[dict]:
    """Structural findings. Orphans are reported only for notes in `considered`:
    notes whose linking has finished and for which no relationship was ever proposed.
    A note whose links are pending, or not yet reasoned, is not neglected."""
    findings = []
    for name, text in notes.items():
        for ref in references(text, name, notes):
            target = ref.target
            if target is None:
                findings.append(
                    {
                        "note": name,
                        "reason": f"{BROKEN_LINK}{ref.raw}",
                        "suggestion": "Review the link target manually; no content was changed.",
                        "evidence": [],
                    }
                )
    for name in sorted(orphans(notes) & set(considered)):
        findings.append(
            {
                "note": name,
                "reason": "Orphaned note",
                "suggestion": "Consider a scientifically justified conceptual relationship; disconnected notes are allowed.",
                "evidence": [],
            }
        )
    titles = {}
    for name, text in notes.items():
        if name.startswith("Concepts/"):
            title = re.search(r"^#\s+(.+)$", text, re.M)
            normalized = (
                re.sub(r"\W", "", title.group(1).casefold())
                if title
                else Path(name).stem.casefold()
            )
            if normalized in titles:
                findings.append(
                    {
                        "note": name,
                        "reason": f"Possible duplicate concept: {titles[normalized]}",
                        "suggestion": "Review scientific equivalence before merging manually.",
                        "evidence": [],
                    }
                )
            titles[normalized] = name
    return findings
