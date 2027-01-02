"""The map of the vault: each entry has one field and a few topics.

Fields say where an entry belongs and never overlap; topics say what it is about and do.
Both are notes of the user, in Fields/ and Topics/. An agent places entries among them and
may propose a new one; notes and properties change only when the user approves a review.

A choice names an existing field or topic by the path of its note, and a proposed one by
its title, until the note exists.
"""

from __future__ import annotations

from pathlib import Path

from .agents import fits
from .connect import KIND_LABELS
from .entries import names, normalized_name, note_path, one_line, plain, properties
from .storage import VaultError, digest, markdown, now
from .store import FIELDS, TOPICS, body

BATCH = 40
MAX_TOPICS = 3
EMPTY = {"field": None, "topics": [], "about": {}}
KINDS = {FIELDS: "field", TOPICS: "topic"}


# --- fields and topics as notes -----------------------------------------------------


def find(store, folder: str, name: str) -> str | None:
    """The note of a field or topic, by its path, title or file name."""
    shelf = store.shelf(folder)
    if name in shelf:
        return name
    key = normalized_name(name)
    return next(
        (n for n, t in shelf.items() if key and key in map(normalized_name, (t, Path(n).stem))),
        None,
    )


def current(store, note: str | None) -> dict:
    """What a note says now. Of several fields only the first counts."""
    meta = properties(store.notes.get(note or "", ""))

    def linked(folder, value):
        found = []
        for text in names(value):
            target = text.removeprefix("[[").removesuffix("]]").split("|")[0].split("#")[0]
            path = find(store, folder, target.strip() + ".md") or find(store, folder, target)
            if path and path not in found:
                found.append(path)
        return found

    return {
        "field": next(iter(linked(FIELDS, meta.get("field"))), None),
        "topics": linked(TOPICS, meta.get("topics")),
        "about": {},
    }


def known(store, organization: dict | None) -> dict:
    """A stored choice as it stands now: a proposal may exist meanwhile, a note may not."""
    value = organization or EMPTY

    def resolve(folder, name):
        return find(store, folder, name) or (name if name in value["about"] else None)

    topics = [t for name in value["topics"] if (t := resolve(TOPICS, name))]
    return {
        "field": resolve(FIELDS, value["field"]) if value["field"] else None,
        "topics": list(dict.fromkeys(topics)),
        "about": value["about"],
    }


def choices(store, organizations: list[dict]) -> dict:
    """Every field and topic the user can choose in a review, the proposed ones last."""
    result = {}
    for folder, key in ((FIELDS, "fields"), (TOPICS, "topics")):
        rows = [
            {"value": name, "title": title, "about": "", "new": False}
            for name, title in store.shelf(folder).items()
        ]
        for value in organizations:
            for name in [value["field"]] if folder == FIELDS else value["topics"]:
                if name in value["about"] and name not in [row["value"] for row in rows]:
                    about = value["about"][name]
                    rows.append({"value": name, "title": name, "about": about, "new": True})
        result[key] = rows
    return result


def accept(store, organization: dict, item: dict) -> dict:
    """The properties for what the user chose; a proposal they kept becomes a note."""
    field = item.get("field", organization["field"])
    topics = item.get("topics", organization["topics"])
    if field is not None and not isinstance(field, str):
        raise VaultError("The field must be a text")
    if not isinstance(topics, list) or any(not isinstance(t, str) for t in topics):
        raise VaultError("topics must be a list of texts")

    def link(folder, name):
        path = find(store, folder, name)
        if path is None:
            if name not in organization["about"]:
                raise VaultError(f"The {KINDS[folder]} {name} no longer exists; reload the reviews")
            path = note_path(folder, name, store.root)
            if path not in store.notes:
                # Not marked as generated: from here on it is the user's.
                text = f"# {plain(name)}\n\n{one_line(organization['about'][name])}\n"
                store.write_note(path, markdown({"kind": KINDS[folder]}, text))
        return f"[[{path.removesuffix('.md')}]]"

    return {
        "field": link(FIELDS, field) if field else None,
        "topics": list(dict.fromkeys(link(TOPICS, t) for t in topics if t)),
    }


# --- asking the agent ---------------------------------------------------------------


def suggest(store, processor, entries: list[dict]) -> dict[str, dict]:
    """A field and topics for each entry, by its id. Large vaults are asked in parts, and
    what one part proposes is offered to the next."""
    config = processor.config
    shelves = {
        folder: {
            name: {
                "name": title,
                "about": body(store.notes[name]).replace(f"# {title}", "", 1).strip()[:1500],
            }
            for name, title in store.shelf(folder).items()
        }
        for folder in (FIELDS, TOPICS)
    }

    def offer(folder, name, about):
        if name in about and not find(store, folder, name):
            shelves[folder].setdefault(name, {"name": name, "about": about[name]})

    for value in proposals(store):
        if value["field"]:
            offer(FIELDS, value["field"], value["about"])
        for topic in value["topics"]:
            offer(TOPICS, topic, value["about"])
    answers: dict[str, dict] = {}
    waiting, size = list(entries), BATCH
    while waiting:
        batch = waiting[:size]
        ids = {
            folder: {f"{letter}{n}": name for n, name in enumerate(shelves[folder], 1)}
            for folder, letter in ((FIELDS, "F"), (TOPICS, "T"))
        }
        payload = {
            **config.question_payload(),
            "fields": [{"id": i, **shelves[FIELDS][n]} for i, n in ids[FIELDS].items()],
            "topics": [{"id": i, **shelves[TOPICS][n]} for i, n in ids[TOPICS].items()],
            "entries": [{**entry, "id": f"E{n}"} for n, entry in enumerate(batch, 1)],
        }
        if len(batch) > 1 and not fits(config, "organizing", payload):
            size = len(batch) // 2
            continue
        result = processor.run("organizing", payload)
        rows = {row["id"]: row for row in result["entries"]}
        taken = {normalized_name(row["name"]) for row in shelves[FIELDS].values()}
        pick = {}
        for folder, key in ((FIELDS, "new_fields"), (TOPICS, "new_topics")):
            new = {}
            for row in result[key]:
                title, same = (
                    " ".join(plain(row["name"]).split())[:60],
                    normalized_name(row["name"]),
                )
                # A topic with the name of a field would hold the whole field.
                if same and not (folder == TOPICS and same in taken):
                    new.setdefault(same, (title, row["about"]))
            if folder == FIELDS:
                taken |= set(new)
            pick[folder] = chooser(shelves[folder], ids[folder], new)
        for n, entry in enumerate(batch, 1):
            row = rows.get(f"E{n}", {"field": "", "topics": []})
            chosen = [pick[TOPICS](name) for name in row["topics"]]
            value = {
                "field": pick[FIELDS](row["field"]),
                "topics": list(dict.fromkeys(filter(None, chosen)))[:MAX_TOPICS],
            }
            used = [(FIELDS, value["field"]), *((TOPICS, t) for t in value["topics"])]
            about = {
                name: shelves[folder][name]["about"]
                for folder, name in used
                if name and name not in store.notes
            }
            answers[entry["id"]] = {**value, "about": about}
        waiting = waiting[size:]
    return answers


def chooser(shelf: dict, ids: dict, new: dict):
    """Turns what the agent wrote, an id or a name, into a choice; anything else is none."""
    by_name = {normalized_name(row["name"]): name for name, row in shelf.items()}

    def choose(said: str) -> str | None:
        key = normalized_name(said)
        name = ids.get(said) or by_name.get(key)
        if name is None and key in new:
            name, about = new[key]
            shelf[name] = {"name": name, "about": about}
            by_name[key] = name
        return name

    return choose


def proposals(store) -> list[dict]:
    """Choices in reviews the user has not decided yet."""
    rows = [
        value
        for review in store.pending()
        for value in (review.get("organization"), *(review.get("entries") or {}).values())
        if value
    ]
    return rows


def describe(store, title: str, kind: str, text: str, now_says: dict) -> dict:
    def title_of(name):
        return store.shelf(name.partition("/")[0])[name]

    return {
        "title": title,
        "kind": kind,
        "text": text[:4000],
        "now": {
            "field": title_of(now_says["field"]) if now_says["field"] else "",
            "topics": [title_of(t) for t in now_says["topics"]],
        },
    }


def describe_document(store, identity: str) -> dict:
    record, reading = store.documents[identity], store.reading(identity)
    core = [idea["text"] for idea in reading["ideas"] if idea["core"]]
    return describe(
        store,
        record["title"],
        KIND_LABELS[record["kind"]],
        "\n".join([reading["gist"], *core]),
        current(store, record["note"]),
    )


def describe_proposal(store, review: dict) -> dict:
    concept = store.concepts[review["concept"]]
    statements = [s["text"] for section in review["sections"].values() for s in section]
    return describe(
        store, concept["name"], "concept", "\n".join(statements), current(store, concept["note"])
    )


# --- new drafts ---------------------------------------------------------------------


def unplaced(store) -> list[dict]:
    """Drafts of new notes that wait for a decision and have no suggestion yet."""
    return [
        r
        for r in store.pending()
        if "organization" not in r
        and (r["kind"] == "paper" or (r["kind"] == "concept" and r["mode"] != "update"))
    ]


def place_drafts(store, processor) -> None:
    entries, asked = [], []
    for review in unplaced(store):
        if review["kind"] == "paper":
            note, entry = (
                store.documents[review["document"]]["note"],
                describe_document(store, review["document"]),
            )
        else:
            note, entry = (
                store.concepts[review["concept"]]["note"],
                describe_proposal(store, review),
            )
        said = current(store, note)
        if said["field"] and said["topics"]:
            store.write_review({**review, "organization": said})  # Already placed by the user.
            continue
        entries.append({**entry, "id": review["id"]})
        asked.append((review, said))
    answers = suggest(store, processor, entries) if entries else {}
    for review, said in asked:
        value = answers[review["id"]]
        value = {
            **value,
            "field": said["field"] or value["field"],
            "topics": said["topics"] or value["topics"],
        }
        store.write_review({**review, "organization": value})
    store.save()


# --- notes that already exist -------------------------------------------------------


def note_of(store, key: str) -> str | None:
    """The generated note of a document or concept; never one the user wrote."""
    record = store.documents.get(key) or store.concepts.get(key) or {}
    note = record.get("note")
    meta = properties(store.notes.get(note or "", ""))
    return note if record.get("kind") != "personal" and meta.get("generated") is True else None


def place_notes(store, processor) -> int:
    """One review with a better place for existing notes; returns how many would change."""
    for review in store.pending(kind="organize"):
        store.write_review({**review, "status": "withdrawn"})
    entries = []
    for key in [*store.documents, *store.concepts]:
        note = note_of(store, key)
        if note is None:
            continue
        if key in store.concepts:
            name, text = store.concepts[key]["name"], body(store.notes[note])
            entry = describe(store, name, "concept", text, current(store, note))
        else:
            entry = describe_document(store, key)
        entries.append({**entry, "id": key})
    changed = {}
    for key, value in (suggest(store, processor, entries) if entries else {}).items():
        said = current(store, note_of(store, key))
        # An agent without an opinion never empties what the user chose.
        value["field"] = value["field"] or said["field"]
        value["topics"] = value["topics"] or said["topics"]
        if (value["field"], value["topics"]) != (said["field"], said["topics"]):
            changed[key] = value
    if changed:
        store.write_review(
            {
                "id": digest(["organize", now(), len(store.reviews)])[:24],
                "kind": "organize",
                "status": "pending",
                "created_at": now(),
                "number": len(store.reviews),
                "entries": changed,
            }
        )
    store.save()
    return len(changed)
