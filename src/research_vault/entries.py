"""Notes as entries: short facts, each a bullet, some of which link to another entry.

A link lives inside the bullet that explains it:

    - Energy balance holds for each realization. → *applies* [[Concepts/X|X]] (p. 3) ^i1

The plugin reads connections back from exactly this form, so the Markdown is the only
record of the network. Python writes a note's managed section when the user approves a
review; afterwards it only inserts approved links and bullets, line by line, and leaves
every other character as the user left it.
"""

from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path

import yaml

from .storage import VaultError, VaultFiles, frontmatter, markdown, replace_section

FOLDERS = ("Literature", "My Work", "My Notes", "Concepts", "Fields", "Topics")
RELATION_LABELS = {
    "applies": "applies",
    "generalizes": "generalizes",
    "special-case": "special case of",
    "supports": "supports",
    "contradicts": "contradicts",
    "same-idea": "same idea as",
}
ARROW = " → "
MANAGED_START, MANAGED_END = "<!-- managed:start -->", "<!-- managed:end -->"
IDEAS, QUESTIONS = "## Core ideas", "## Open questions"
CONNECTIONS = "## Connections"
SECTION_TITLES = {
    "definition": "## Definition",
    "equations": "## Fundamental equations",
    "assumptions": "## Assumptions",
    "properties": "## Important properties",
    "literature": "## Relevant literature",
    "related": "## Related concepts",
    "applications": "## Applications to the project",
}
ADDITIONS = "## Your additions\n\nWrite here. This section is never changed by the tool.\n"


def valid_note(name: str) -> bool:
    parts = Path(name).parts
    return (
        len(parts) >= 2
        and parts[0] in FOLDERS
        and name.endswith(".md")
        and not any(c in name for c in "\\[]|#^\n\r")
        and ".." not in parts
    )


def read_notes(root: Path) -> dict[str, str]:
    """Every note of the research folders; notes whose name cannot be linked are left out."""
    notes, files = {}, VaultFiles(root)
    for folder in FOLDERS:
        for p in sorted(files.glob(folder, "*.md")):
            name = p.relative_to(root).as_posix()
            path = files.path(name) if valid_note(name) else None
            if path is not None:
                # Obsidian on Windows may write CRLF; every edit works on LF text.
                notes[name] = path.read_text(encoding="utf-8").replace("\r\n", "\n")
    return notes


def properties(text: str) -> dict:
    """The note's properties; a personal note without them, or with broken ones, has none."""
    try:
        return frontmatter(text)[0]
    except VaultError:
        return {}


def names(value) -> list[str]:
    """A property that may be one text or a list of texts."""
    values = value if isinstance(value, list) else [value]
    return [v.strip() for v in values if isinstance(v, str) and v.strip()]


def heading(name: str, text: str) -> str:
    body = text.split("\n---\n", 1)[-1] if text.startswith("---\n") else text
    match = re.search(r"^# +(.+)$", body, re.M)
    return match[1].strip() if match else Path(name).stem


def normalized_name(value: str) -> str:
    """Spelling-insensitive form of a concept name. Equal forms are the same name; whether
    two different names mean the same notion is never decided here."""
    value = unicodedata.normalize("NFKD", value.casefold())
    value = "".join(c for c in value if not unicodedata.combining(c))
    words = re.sub(r"[^\w]+", " ", value).split()
    return " ".join(
        w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith(("ss", "us", "is")) else w
        for w in words
    )


def math_markdown(text: str) -> str:
    """Normalize delimiters only; never interpret or repair mathematical expressions."""
    text = re.sub(r"\\\[(.*?)\\\]", lambda m: "$$" + m[1] + "$$", text, flags=re.S)
    return re.sub(r"\\\((.*?)\\\)", lambda m: "$" + m[1] + "$", text, flags=re.S)


def one_line(text: str) -> str:
    """Text that fits in one bullet and cannot end the managed section or fake a block id."""
    text = " ".join(math_markdown(text).split()).replace("<!--", "&lt;!--")
    return re.sub(r"\s\^([A-Za-z0-9-]+)$", r" \1", text)


def plain(value) -> str:
    """Bibliographic text that cannot form a link, a tag or a comment."""
    table = str.maketrans({"[": "［", "]": "］", "<": "＜", ">": "＞", "|": "¦"})
    return " ".join(str(value or "").split()).translate(table)


def safe_filename(title: str, room: int) -> str:
    title = unicodedata.normalize("NFC", title)
    title = re.sub(r'[<>:"/\\|?*\[\]#^\x00-\x1f\x7f]', " ", title)
    title = re.sub(r"\s+", " ", title).strip(" .") or "Untitled"
    if re.match(r"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", title, re.I):
        title = "_" + title
    if room < 12:
        raise VaultError("The vault path is too long for portable note filenames")
    while len(title.encode("utf-8")) > room or len(title.encode("utf-16-le")) // 2 > room:
        title = title[:-1]
    return title.rstrip(" .")


def note_path(folder: str, title: str, root: Path, suffix: str = "") -> str:
    ending = f"{suffix}.md"
    room = min(180, 240 - len(str(root)) - len(folder) - 2 - len(ending))
    return f"{folder}/{safe_filename(title, room)}{ending}"


def wikilink(note: str, label: str, block: str | None = None) -> str:
    label = plain(label).replace("］", ")").replace("［", "(")
    return f"[[{note.removesuffix('.md')}{'#^' + block if block else ''}|{label}]]"


def relation_link(relation: str, link: str) -> str:
    return f"*{RELATION_LABELS[relation]}* {link}"


# --- references to the source -------------------------------------------------------


def reference(evidence: dict, library: str, titles: dict[str, str] | None = None) -> dict:
    """Where an idea was read: a label and, for a Zotero PDF, a link that opens the page."""
    page = re.fullmatch(r"page (\d+)", evidence["locator"])
    source = evidence["source"]
    if page and re.fullmatch(r"[A-Z0-9]{8}", source):
        scope = f"groups/{library.split('/')[1]}" if library.startswith("groups/") else "library"
        extra = (titles or {}).get(source, "")
        return {
            "label": f"p. {page[1]}{f', {extra}' if extra else ''}",
            "url": f"zotero://open-pdf/{scope}/items/{source}?page={page[1]}",
        }
    name = Path(source.replace("\\", "/")).name
    if page:
        return {"label": f"{name}, p. {page[1]}", "url": None}
    section = evidence.get("section")
    return {"label": f"{name}{f', {plain(section)}' if section else ''}", "url": None}


def reference_text(refs: list[dict]) -> str:
    parts = dict.fromkeys(
        f"[{r['label']}]({r['url']})" if r.get("url") else plain(r["label"]) for r in refs
    )
    # Parentheses in a label would end the reference group early when it is read back.
    return (
        "("
        + "; ".join(p if p.startswith("[") else p.translate({40: "[", 41: "]"}) for p in parts)
        + ")"
        if parts
        else ""
    )


def bullet(text: str, block: str, refs: list[dict] = (), links: list[str] = ()) -> str:
    line = "- " + one_line(text)
    if links:
        line += ARROW + " · ".join(links)
    return " ".join(filter(None, [line, reference_text(list(refs)), f"^{block}"]))


# --- line-level edits of an existing note -------------------------------------------


def _line(text: str, block: str) -> re.Match | None:
    """The bullet carrying a block id: its body, its reference group and its ending."""
    return re.search(
        r"^(?P<body>[ \t]*[-*+] .*?)(?P<refs> \((?:[^()\n]|\([^()\n]*\))*\))?"
        rf"(?P<end>[ \t]+\^{re.escape(block)}[ \t]*)$",
        text,
        re.M,
    )


def has_block(text: str, block: str) -> bool:
    return _line(text, block) is not None


def linked_in(line: str, note: str) -> bool:
    return re.search(rf"\[\[{re.escape(note.removesuffix('.md'))}(?:[#|\]])", line) is not None


def insert_link(text: str, block: str, note: str, link: str) -> str | None:
    """Add a link to one bullet; None when the user removed that bullet."""
    match = _line(text, block)
    if match is None:
        return None
    if linked_in(match[0], note):
        return text
    joint = " · " if ARROW in match["body"] and "[[" in match["body"] else ARROW
    line = match["body"] + joint + link + (match["refs"] or "") + match["end"]
    return text[: match.start()] + line + text[match.end() :]


def cut_link(text: str, note: str, relation: str, block: str | None = None) -> str | None:
    """Take a link out of its bullet, or the whole line when it only states that link.

    None when no such line exists: a link inside the user's own sentences is theirs.
    """
    target = rf"\[\[{re.escape(note.removesuffix('.md'))}(?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\]"
    mark = rf"\*{re.escape(RELATION_LABELS[relation])}\* {target}"
    for match in re.finditer(r"^.*$", text, re.M):
        line = match[0]
        if block and not re.search(rf"[ \t]\^{re.escape(block)}[ \t]*$", line):
            continue
        if re.fullmatch(rf"[ \t]*[-*+] {mark}(?:: .*)?", line):
            before, after = text[: match.start()].rstrip("\n"), text[match.end() + 1 :]
            title = before.rpartition("\n")[2].rstrip()
            emptied = re.match(r"\s*(?:#{1,2} |<!-- managed:end|\Z)", after)
            if title not in {CONNECTIONS, SECTION_TITLES["related"]} or not emptied:
                return text[: match.start()] + after
            # The section held nothing else.
            before, rest = before.rpartition("\n")[0].rstrip("\n"), after.lstrip("\n")
            return before + ("\n\n" if rest.startswith("#") else "\n") + rest
        shorter = re.sub(f"{ARROW}{mark} · ", ARROW, line, count=1)
        if shorter == line:
            shorter = re.sub(f"(?:{ARROW}| · ){mark}", "", line, count=1)
        if shorter != line:
            return text[: match.start()] + shorter + text[match.end() :]
    return None


def append_line(text: str, title: str, line: str) -> str:
    """Add a bullet to a section, creating the section in its place when it is missing."""
    managed = MANAGED_START in text and MANAGED_END in text
    limit = text.index(MANAGED_END) if managed else len(text)
    found = re.search(rf"^{re.escape(title)}[ \t]*$", text[:limit], re.M)
    if found is None:
        order = list(SECTION_TITLES.values())
        later = order[order.index(title) + 1 :] if title in order else []
        if title == IDEAS:
            later = [QUESTIONS]
        starts = [
            m.start()
            for t in later
            if (m := re.search(rf"^{re.escape(t)}[ \t]*$", text[:limit], re.M))
        ]
        at = min(starts, default=limit)
        before, after = text[:at].rstrip("\n"), text[at:]
        return f"{before}\n\n{title}\n\n{line}\n" + ("\n" if starts else "") + after
    after_title = found.end()
    following = re.search(r"^#{1,2} ", text[after_title:limit], re.M)
    end = after_title + following.start() if following else limit
    body = text[after_title:end].rstrip("\n")
    gap = "\n\n" if following else "\n"
    joint = "\n" if body.strip() else "\n\n"
    return text[:after_title] + body + joint + line + gap + text[end:]


def set_properties(text: str, values: dict) -> str:
    """Change or add properties, keeping the bytes of every other property and comment."""
    meta, _ = frontmatter(text)
    head, tail = text[4:].split("\n---\n", 1)
    head += "\n"
    for key, value in values.items():
        if key in meta and meta[key] == value:
            continue
        field = f"{key}: {json.dumps(value, ensure_ascii=False)}\n"
        node = yaml.compose(head)
        match = [(k, v) for k, v in node.value if k.value == key] if node else []
        if len(match) > 1:
            raise VaultError(f"The note has two {key} properties")
        if match:
            start = match[0][0].start_mark.index
            end = match[0][1].end_mark.index
            if match[0][1].end_mark.column:
                end = head.find("\n", end) + 1
            head = head[:start] + field + head[end:]
        else:
            head += field
    return "---\n" + head.rstrip("\n") + "\n---\n" + tail


# --- whole notes --------------------------------------------------------------------


def generated_note(meta: dict, managed: str, additions: str = "") -> str:
    return markdown(
        meta,
        f"{MANAGED_START}\n{managed.rstrip()}\n{MANAGED_END}\n\n"
        + (f"## Your additions\n\n{additions.strip()}\n" if additions.strip() else ADDITIONS),
    )


def replace_managed(text: str, identity: str, managed: str) -> str:
    meta = properties(text)
    if meta.get("id") != identity or meta.get("generated") is not True:
        raise VaultError("Refusing to overwrite a note that the tool did not generate")
    return replace_section(text, "managed", managed)


def page_ranges(locators: list[str]) -> str:
    """'page 1', 'page 2', 'page 6' -> 'pages 1–2, 6'."""
    numbers = sorted(
        {int(m[1]) for locator in locators if (m := re.fullmatch(r"page (\d+)", locator))}
    )
    spans = []
    for n in numbers:
        if spans and n == spans[-1][1] + 1:
            spans[-1][1] = n
        else:
            spans.append([n, n])
    text = ", ".join(f"{a}–{b}" if a != b else str(a) for a, b in spans)
    return f"page{'s' if len(numbers) != 1 else ''} {text}" if numbers else ""


def source_managed(
    title: str, byline: str, gist: str, bullets: list[str], questions: list[str], coverage: str
) -> str:
    parts = [f"# {plain(title)}", byline, f"**Gist:** {one_line(gist)}"]
    if coverage:
        parts.append(f"> [!info] {coverage}")
    parts.append(f"{IDEAS}\n\n" + "\n".join(bullets))
    if questions:
        parts.append(f"{QUESTIONS}\n\n" + "\n".join(f"- {one_line(q)}" for q in questions))
    return "\n\n".join(filter(None, parts)) + "\n"


def concept_managed(title: str, sections: dict[str, list[str]]) -> str:
    """Sections in a fixed order; an empty one is left out and appears when it has content."""
    parts = [f"# {plain(title)}"]
    for key, label in SECTION_TITLES.items():
        if sections.get(key):
            parts.append(f"{label}\n\n" + "\n".join(sections[key]))
    return "\n\n".join(parts) + "\n"
