"""Links the user makes or removes in the Research Log.

They are the same links the agents propose: the same record in the state, written by the
same code into the same lines of the notes. Only the approval differs: making the link is
the approval. So agents know these links, and never propose what the user removed.
"""

from __future__ import annotations

from .connect import pair_key, words
from .decisions import endpoint, explained, place
from .documents import OWN_WORK
from .entries import (
    RELATION_LABELS,
    cut_link,
    has_block,
    heading,
    linked_in,
    normalized_name,
    note_path,
    one_line,
    plain,
    wikilink,
)
from .storage import VaultError, digest, markdown
from .store import FIELDS, TOPICS

RELATIONS = {label: key for key, label in RELATION_LABELS.items()}


def text_of(value, what: str) -> str:
    if value is None:
        return ""
    if not isinstance(value, str) or len(value) > 2000:
        raise VaultError(f"{what} must be a text of at most 2000 characters")
    return one_line(value)


def relation_of(request: dict) -> str:
    relation = request.get("relation")
    if not isinstance(relation, str) or relation not in RELATIONS:
        raise VaultError("Choose how the two are related")
    return RELATIONS[relation]


def identify(store, note) -> dict | None:
    """What the tool knows a note as, or None for a note it never met."""
    if not isinstance(note, str) or note not in store.notes:
        raise VaultError("The note no longer exists; look again in the Research Log")
    if note.startswith("Concepts/"):
        key = next((k for k, c in store.concepts.items() if c.get("note") == note), None)
        return {"concept": key} if key else None
    if note.startswith("My Notes/"):
        return {"document": f"note:{note}"}
    for identity, record in store.documents.items():
        if record.get("note") != note:
            continue
        if not store.available(identity):
            # Its ideas are about to change, and with them where a link belongs.
            raise VaultError(f"{record['label']} has a new reading in Reviews; decide it first")
        return {"document": identity}
    return None


def end_of(store, note, idea=None) -> dict:
    """One end of a new link: a concept, a note of the user, or an idea of a document."""
    end = identify(store, note)
    if end is None:
        raise VaultError(f"{note} was not written by the tool, so it cannot be linked here")
    if note.startswith("My Notes/"):
        # A note too short or too new to have been read can be linked all the same.
        title = heading(note, store.notes[note])
        store.documents.setdefault(
            end["document"],
            {
                "kind": "personal",
                "role": "manuscript",
                "title": title,
                "label": plain(title),
                "work": OWN_WORK,
                "metadata": {"title": title},
                "note": note,
                "status": "unread",
                "source": None,
                "present": True,
            },
        )
    elif "document" in end and idea is not None:
        if not isinstance(idea, str) or not has_block(store.notes[note], idea):
            raise VaultError("The idea is no longer in the note; choose it again")
        return {**end, "idea": idea}
    return end


def identity(end: dict) -> str:
    return end.get("document") or end["concept"]


def new_rumor(store, request: dict) -> str:
    """The note of a notion the user names, as New rumor writes it; returns its path."""
    title = plain(text_of(request.get("name"), "The name"))
    key = store.state["vocabulary"].get(normalized_name(title))
    if not normalized_name(title):
        raise VaultError("Give the concept a name")
    note = store.concepts.get(key, {}).get("note") or note_path("Concepts", title, store.root)
    if note.casefold() in {n.casefold() for n in store.notes}:
        raise VaultError(f"The concept {title} already exists; choose it in the list")
    meta = {"kind": "concept", "status": "lead"}
    for name, folder in (("field", FIELDS), ("topic", TOPICS)):
        place = request.get(name)
        if not place:
            continue
        if place not in store.shelf(folder):
            raise VaultError(f"The {name} no longer exists; choose it again")
        link = f"[[{place.removesuffix('.md')}]]"
        meta |= {"field": link} if name == "field" else {"topics": [link]}
    why = text_of(request.get("why"), "The reason")
    text = f"# {title}\n" + (f"\n**Why it matters:** {why}\n" if why else "")
    store.write_note(note, markdown(meta, text))
    store.locate_concepts()
    return note


def add(store, request) -> dict:
    """Write the links the user made. All of them are written, or none is."""
    rows = request.get("links") if isinstance(request, dict) else None
    if not isinstance(rows, list) or not rows or any(not isinstance(r, dict) for r in rows):
        raise VaultError("Choose two entries to link")
    before = set(store.changes)
    concept = request.get("concept")
    created = new_rumor(store, concept) if isinstance(concept, dict) else None
    for row in rows:
        relation = relation_of(row)
        target_note = row.get("target") or created
        source = end_of(store, row.get("source"), row.get("idea"))
        target = end_of(store, target_note, row.get("target_idea"))
        if source == target or row["source"] == target_note:
            raise VaultError("An entry cannot be linked to itself")
        if "concept" in source and "document" in target:
            raise VaultError("Link the paper or note to the concept, not the other way round")
        if store.documents.get(source.get("document"), {}).get("kind") in {
            "literature",
            "manuscript",
        } and not source.get("idea"):
            raise VaultError("Choose the idea that carries the link")
        link = {
            "id": link_id(source, target, relation),
            "source": source,
            "target": target,
            "relation": relation,
            "explanation": text_of(row.get("explanation"), "The reason"),
            "by": "user",
        }
        old = store.notes[row["source"]]
        placed = place(store, link)
        if placed is not True or store.notes[row["source"]] == old:
            raise VaultError("These two are already linked there; change that line in the note")
        store.state["links"][link["id"]] = {**link, "placed": True}
        key = pair_key(identity(source), identity(target), relation)
        store.state["rejected"] = [r for r in store.state["rejected"] if r != key]
    return {"linked": len(rows), "concept": created, "notes": written(store, before)}


def remove(store, request) -> dict:
    """Take one written link out of its note, whoever proposed it."""
    if not isinstance(request, dict):
        raise VaultError("Choose a link to remove")
    relation, note, other = relation_of(request), request.get("source"), request.get("target")
    source, target = identify(store, note), identify(store, other)
    idea = request.get("idea")
    if idea is not None and not isinstance(idea, str):
        raise VaultError("The idea must be a text")
    before = set(store.changes)
    text = cut_link(store.notes[note], other, relation, idea)
    if text is None:
        raise VaultError("The link is part of your own text; change it in the note")
    store.write_note(note, text)
    if source and target:
        ends = (identity(source), identity(target))
        links = store.state["links"]
        gone = [
            k
            for k, v in links.items()
            if (identity(v["source"]), identity(v["target"])) == ends
            and v["relation"] == relation
            and (idea is None or v["source"].get("idea") == idea)
        ]
        records = [links.pop(k) for k in gone]
        left = [v for v in links.values() if (identity(v["source"]), identity(v["target"])) == ends]
        if "concept" in target and not any(v["placed"] is True for v in left):
            unlist(store, records, other)
        if not any(v["relation"] == relation and v["placed"] is True for v in left):
            key = pair_key(*ends, relation)
            if key not in store.state["rejected"]:
                store.state["rejected"].append(key)
    return {"removed": True, "notes": written(store, before)}


def unlist(store, records: list[dict], concept_note: str) -> None:
    """Drop the line that the removed links put under a concept's relevant literature."""
    text = store.notes[concept_note]
    for link in records:
        start = endpoint(store, link["source"])
        if start and "document" in link["source"]:
            # Exactly as written; a line the user changed stays.
            line = explained(wikilink(*start), link["explanation"])
            text = text.replace(f"{line}\n", "", 1)
    if text != store.notes[concept_note]:
        store.write_note(concept_note, text)


def link_id(source: dict, target: dict, relation: str) -> str:
    return digest([identity(source), source.get("idea"), target, relation])[:24]


def written(store, before: set[str]) -> list[str]:
    return sorted(n for n in set(store.changes) - before if n in store.notes)


def carried(store, focus: str) -> list[dict]:
    """The user's links of a document whose new reading waits for a decision. The review
    offers them with the new ideas; no agent is asked about them again."""
    record = store.documents[focus]
    text = store.notes.get(record.get("note"))
    if record["kind"] == "personal" or text is None:
        return []
    reading = store.reading(focus)
    ideas = {i["id"]: i for i in reading["ideas"]}
    old = {i["id"]: i for i in reading.get("previous", {}).get("reading", {}).get("ideas", [])}
    found = {}
    for link in store.state["links"].values() if ideas else []:
        if link.get("by") != "user" or link["source"].get("document") != focus:
            continue
        end, idea = endpoint(store, link["target"]), link["source"]["idea"]
        line = next((x for x in text.splitlines() if x.rstrip().endswith(f" ^{idea}")), "")
        if link["placed"] is not True or end is None or not linked_in(line, end[0]):
            continue  # Taken out of the note by hand.
        if idea not in ideas:
            # That idea was not found again: the most similar one is offered instead.
            said = words(old.get(idea, {}).get("text", line))
            idea = max(ideas, key=lambda i: (len(said & words(ideas[i]["text"])), ideas[i]["core"]))
        source = {"document": focus, "idea": idea}
        key = link_id(source, link["target"], link["relation"])
        found[key] = {**{k: v for k, v in link.items() if k != "placed"}, "id": key}
        found[key]["source"] = source
    return list(found.values())
