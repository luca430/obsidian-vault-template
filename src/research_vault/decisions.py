"""Reviews as the window shows them, and what the user's decisions write into notes.

Agents only ever add pending reviews. Notes change here alone, on an explicit decision,
and only by what that decision accepted.
"""

from __future__ import annotations

from . import organizing
from .connect import pair_key
from .entries import (
    CONNECTIONS,
    IDEAS,
    MANAGED_START,
    RELATION_LABELS,
    SECTION_TITLES,
    append_line,
    bullet,
    concept_managed,
    cut_link,
    generated_note,
    has_block,
    insert_link,
    linked_in,
    note_path,
    one_line,
    plain,
    properties,
    reference,
    relation_link,
    replace_managed,
    set_properties,
    source_managed,
    wikilink,
)
from .storage import VaultError, now
from .store import body

DECISIONS = {"approved", "rejected"}


# --- what a review shows ------------------------------------------------------------


def references(store, identity: str, idea: dict) -> list[dict]:
    record = store.documents[identity]
    library = store.config.zotero.get("library", "users/0")
    return [reference(e, library, record.get("attachment_titles")) for e in idea["evidence"]]


def target_view(store, target: dict) -> dict:
    if "concept" in target:
        concept = store.concepts[target["concept"]]
        return {"label": concept["name"], "kind": "concept", "text": "", "waiting": False}
    record = store.documents[target["document"]]
    idea = store.ideas(target["document"]).get(target.get("idea"), {})
    return {
        "label": record["label"],
        "kind": record["kind"],
        "text": idea.get("text", ""),
        "waiting": not store.available(target["document"]),
    }


def link_view(store, link: dict) -> dict:
    return {
        "id": link["id"],
        "idea": link["source"].get("idea"),
        "relation": RELATION_LABELS[link["relation"]],
        "explanation": link["explanation"],
        "target": target_view(store, link["target"]),
        "yours": link.get("by") == "user",
    }


def idea_view(store, identity: str, idea: dict) -> dict:
    return {
        "id": idea["id"],
        "text": idea["text"],
        "core": idea["core"],
        "unverified": idea.get("unverified", False),
        "references": references(store, identity, idea),
        "quotes": [e["quote"] for e in idea["evidence"]],
    }


def undecided(store, review: dict) -> list[str]:
    """Documents a concept draws on whose own draft still waits for a decision."""
    return [
        d
        for d in review.get("documents", [])
        if store.documents[d]["kind"] != "personal"
        and store.documents[d].get("decision") == "pending"
    ]


def view(store, review: dict) -> dict:
    if review["kind"] == "organize":
        return organize_view(store, review)
    shown = {k: review[k] for k in ("id", "kind", "created_at")}
    if review["kind"] == "concept":
        concept = store.concepts[review["concept"]]
        places = (
            placement_view(store, review, concept["note"]) if review["mode"] != "update" else {}
        )
        return {
            **shown,
            **places,
            "mode": review["mode"],
            "title": concept["name"],
            "waiting_for": [store.documents[d]["label"] for d in undecided(store, review)],
            "sections": [
                {
                    "key": key,
                    "title": SECTION_TITLES[key].removeprefix("## "),
                    "statements": [
                        {
                            "id": s["id"],
                            "text": s["text"],
                            "sources": [
                                {
                                    "label": store.documents[x["document"]]["label"],
                                    "text": store.ideas(x["document"])
                                    .get(x["idea"], {})
                                    .get("text", ""),
                                }
                                for x in s["sources"]
                            ],
                        }
                        for s in statements
                    ],
                }
                for key, statements in review["sections"].items()
            ],
            "uses": [
                {
                    **link_view(store, link),
                    "from": store.documents[link["source"]["document"]]["label"],
                    "text": store.ideas(link["source"]["document"])
                    .get(link["source"]["idea"], {})
                    .get("text", ""),
                }
                for link in review["links"]
            ],
            "related": [link_view(store, link) for link in review["related"]],
        }
    identity = review["document"]
    record, reading = store.documents[identity], store.reading(identity)
    linked = {link["source"]["idea"] for link in review["links"]}
    return {
        **shown,
        "title": record["title"],
        "label": record["label"],
        "document_kind": record["kind"],
        "note": record["note"],
        "replaces": record["kind"] != "personal" and record["note"] in store.notes,
        "gist": reading["gist"],
        "coverage": record.get("coverage", ""),
        # An idea outside the core is worth showing when it connects to something.
        "ideas": [
            idea_view(store, identity, i)
            for i in reading["ideas"]
            if i["core"] or i["id"] in linked
        ],
        "kept_ideas": sum(not i["core"] and i["id"] not in linked for i in reading["ideas"]),
        "questions": reading["questions"],
        "links": [link_view(store, link) for link in review["links"]],
        **placement_view(store, review, record["note"]),
    }


def placement(store, review: dict, note: str | None) -> dict:
    """The field and topics a draft suggests; without a suggestion, those of its note."""
    if "organization" in review:
        return organizing.known(store, review["organization"])
    return organizing.current(store, note)


def placement_view(store, review: dict, note: str | None) -> dict:
    value = placement(store, review, note)
    return {
        "field": value["field"],
        "topics": value["topics"],
        "choices": organizing.choices(store, [value]),
    }


def organize_view(store, review: dict) -> dict:
    """Existing notes with their place now and the suggested one."""
    rows, values = [], []
    for key, stored in review["entries"].items():
        note = organizing.note_of(store, key)
        if note is None:
            continue  # Deleted meanwhile.
        value, now_says = organizing.known(store, stored), organizing.current(store, note)
        values.append(value)
        record = store.documents.get(key)
        rows.append(
            {
                "id": key,
                "label": record["label"] if record else store.concepts[key]["name"],
                "title": record["title"] if record else store.concepts[key]["name"],
                "note": note,
                "now": {k: now_says[k] for k in ("field", "topics")},
                "field": value["field"],
                "topics": value["topics"],
            }
        )
    return {
        "id": review["id"],
        "kind": "organize",
        "created_at": review["created_at"],
        "title": "Fields and topics",
        "entries": rows,
        "choices": organizing.choices(store, values),
    }


def listing(store) -> dict:
    order = {"paper": 0, "links": 1, "concept": 2, "organize": 3}
    pending = sorted(store.pending(), key=lambda r: (order[r["kind"]], r["number"]))
    return {"reviews": [view(store, r) for r in pending]}


# --- decisions ----------------------------------------------------------------------


def chosen(request: dict, field: str, offered: list[str]) -> set[str]:
    """The ids the user kept; a field left out keeps everything offered."""
    value = request.get(field)
    if value is None:
        return set(offered)
    if not isinstance(value, list) or not set(value) <= set(offered):
        raise VaultError(f"The review changed: reload it before deciding ({field})")
    return set(value)


def texts(request: dict, field: str) -> dict[str, str]:
    value = request.get(field) or {}
    if not isinstance(value, dict) or any(
        not isinstance(v, str) or not v.strip() for v in value.values()
    ):
        raise VaultError(f"Edited {field} must not be empty")
    return value


def text_list(request: dict, field: str, default: list[str]) -> list[str]:
    value = request.get(field)
    if value is None:
        return default
    if not isinstance(value, list) or any(not isinstance(v, str) for v in value):
        raise VaultError(f"{field} must be a list of texts")
    return list(dict.fromkeys(" ".join(v.split()) for v in value if v.strip()))


def decide(store, request) -> dict:
    """Apply a batch of decisions. All are checked and written together, or none is."""
    decisions = request.get("decisions") if isinstance(request, dict) else None
    if not isinstance(decisions, list) or not decisions:
        raise VaultError("Choose at least one review to decide")
    selected = []
    for item in decisions:
        review = store.reviews.get(item.get("id")) if isinstance(item, dict) else None
        if review is None or review["status"] != "pending":
            raise VaultError("A review was already decided; reload the reviews")
        if item.get("decision") not in DECISIONS:
            raise VaultError("Decide approved or rejected")
        selected.append((review, item))
    if len({r["id"] for r, _ in selected}) != len(selected):
        raise VaultError("A review was decided twice in one request")
    # Papers first: a concept decided in the same batch then finds their notes.
    selected.sort(key=lambda pair: ("concept", "organize").count(pair[0]["kind"]))
    before = set(store.changes)
    for review, item in selected:
        approved = item["decision"] == "approved"
        if review["kind"] == "organize":
            if approved:
                approve_places(store, review, item)
        elif review["kind"] == "concept":
            (approve_concept if approved else reject_concept)(store, review, item)
        else:
            (approve_document if approved else reject_document)(store, review, item)
        store.write_review(
            {**review, "status": item["decision"], "decided_at": now(), "decision": item}
        )
    place_links(store)
    changed = sorted(n for n in set(store.changes) - before if n in store.notes)
    return {"decided": len(selected), "notes": changed}


def accept_links(store, links: list[dict], kept: set[str]) -> None:
    for link in links:
        if link["id"] in kept:
            store.state["links"][link["id"]] = {**link, "placed": False}
        else:
            source = link["source"].get("document") or link["source"]["concept"]
            target = link["target"].get("document") or link["target"]["concept"]
            key = pair_key(source, target, link["relation"])
            if key not in store.state["rejected"]:
                store.state["rejected"].append(key)


def byline(record: dict) -> str:
    if record["kind"] == "manuscript":
        return f"Own work · {plain(record['metadata'].get('document_type', 'manuscript'))}"
    data = record["metadata"]
    parts = [
        plain("; ".join(data.get("authors", []))),
        plain(data.get("year")),
        plain(data.get("publication")),
        f"[Open in Zotero]({data['zotero']})",
    ]
    return " · ".join(filter(None, parts))


def approve_document(store, review: dict, item: dict) -> None:
    identity = review["document"]
    record, reading = store.documents[identity], store.reading(identity)
    offered = [link["id"] for link in review["links"]]
    kept = chosen(item, "links", offered)
    if review["kind"] == "links":
        accept_links(store, review["links"], kept)
        return
    linked = {link["source"]["idea"] for link in review["links"] if link["id"] in kept}
    visible = [i["id"] for i in reading["ideas"] if i["core"]]
    extra = {link["source"]["idea"] for link in review["links"]} - set(visible)
    ideas = chosen(item, "ideas", [*visible, *extra])
    # Without an explicit choice, an idea outside the core appears only with its link.
    if item.get("ideas") is None:
        ideas -= extra - linked
    if not ideas:
        raise VaultError(f"{record['label']}: keep at least one idea, or reject the review")
    edited = texts(item, "idea_texts")
    if not set(edited) <= {i["id"] for i in reading["ideas"]}:
        raise VaultError("The review changed: reload it before deciding (ideas)")
    gist = item.get("gist", reading["gist"])
    if not isinstance(gist, str) or not gist.strip():
        raise VaultError(f"{record['label']}: the gist must not be empty")
    reading = {
        **{k: v for k, v in reading.items() if k not in {"document", "previous"}},
        "gist": one_line(gist),
        "questions": text_list(item, "questions", reading["questions"]),
        "ideas": [
            {**i, "text": one_line(edited[i["id"]])} if i["id"] in edited else i
            for i in reading["ideas"]
        ],
    }
    managed = source_managed(
        record["title"],
        byline(record),
        reading["gist"],
        [
            bullet(i["text"], i["id"], references(store, identity, i))
            for i in reading["ideas"]
            if i["id"] in ideas
        ],
        reading["questions"],
        record.get("coverage", ""),
    )
    values = organizing.accept(store, placement(store, review, record["note"]), item)
    old = store.notes.get(record["note"])
    if old is None:
        data = record["metadata"]
        text = generated_note(
            {
                "id": identity,
                "generated": True,
                "kind": record["kind"],
                "aliases": [record["label"]],
                **(
                    {
                        "authors": data.get("authors", []),
                        "year": data.get("year"),
                        "zotero": data["zotero"],
                    }
                    if record["kind"] == "literature"
                    else {}
                ),
                "status": "in-progress",
                **values,
            },
            managed,
        )
    else:
        text = set_properties(replace_managed(old, identity, managed), values)
        # The new section no longer contains the links of the previous one.
        for link in store.state["links"].values():
            if link["source"].get("document") == identity:
                link["placed"] = "replaced"
    store.write_note(record["note"], text)
    store.write_reading(identity, reading)
    record.update(decision="approved", shown=sorted(ideas))
    accept_links(
        store,
        review["links"],
        {k["id"] for k in review["links"] if k["id"] in kept and k["source"]["idea"] in ideas},
    )


def reject_document(store, review: dict, item: dict) -> None:
    identity = review["document"]
    record, reading = store.documents[identity], store.reading(identity)
    if review["kind"] == "links":
        accept_links(store, review["links"], set())
        return
    previous = reading.get("previous")
    if previous:
        # A rejected new reading leaves the note, and what is known of it, as they were.
        store.write_reading(identity, previous["reading"])
        record.update(previous["record"])
    else:
        record["decision"] = "rejected"


def approve_concept(store, review: dict, item: dict) -> None:
    key, concept = review["concept"], store.concepts[review["concept"]]
    waiting = undecided(store, review)
    if waiting:
        labels = ", ".join(store.documents[d]["label"] for d in waiting)
        raise VaultError(f"Decide these drafts before the concept {concept['name']}: {labels}")
    title = item.get("title", concept["name"])
    if not isinstance(title, str) or not title.strip():
        raise VaultError("The concept needs a name")
    title = concept["name"] if review["mode"] != "new" else plain(title)
    links = [k for k in review["links"] if store.available(k["source"]["document"])]
    kept = chosen(item, "links", [k["id"] for k in review["links"]])
    related = chosen(item, "related", [k["id"] for k in review["related"]])
    offered = [s["id"] for section in review["sections"].values() for s in section]
    statements = chosen(item, "statements", offered)
    edited = texts(item, "statement_texts")
    shown = {d: {*store.documents[d].get("shown", [])} for d in review["documents"]}
    for link in links:
        if link["id"] in kept:
            shown[link["source"]["document"]].add(link["source"]["idea"])

    def line(statement):
        sources = {
            s["document"]: s
            for s in reversed(statement["sources"])
            if store.available(s["document"])
        }
        if not sources:
            return None
        cited = "; ".join(
            wikilink(
                store.documents[d]["note"],
                store.documents[d]["label"],
                s["idea"]
                if s["idea"] in shown[d] and store.documents[d]["kind"] != "personal"
                else None,
            )
            for d, s in reversed(sources.items())
        )
        return f"- {one_line(edited.get(statement['id'], statement['text']))} ({cited})"

    sections = {
        name: [text for s in rows if s["id"] in statements and (text := line(s))]
        for name, rows in review["sections"].items()
    }
    if review["mode"] == "update":
        text = store.notes[concept["note"]]
        for name, lines in sections.items():
            for added in lines:
                text = append_line(text, SECTION_TITLES[name], added)
        store.write_note(concept["note"], text)
    else:
        managed = concept_managed(title, sections)
        places = organizing.accept(store, placement(store, review, concept["note"]), item)
        old = store.notes.get(concept.get("note") or "")
        if old is None:
            name = note_path("Concepts", title, store.root)
            if name in store.notes:
                raise VaultError(f"{name} already exists")
            text = generated_note(
                {
                    "id": key,
                    "generated": True,
                    "kind": "concept",
                    "status": "in-progress",
                    **places,
                },
                managed,
            )
        else:
            # Developing a lead: the same note, so its name and every link to it stay.
            name, meta = concept["note"], properties(old)
            old = lift_links(store, key, old)
            own = "\n".join(r for r in body(old).splitlines() if not r.startswith("# ")).strip()
            text = generated_note(
                {
                    **meta,
                    **places,
                    "id": key,
                    "generated": True,
                    "kind": "concept",
                    "status": "in-progress",
                },
                managed,
                own,
            )
        concept.update(name=title, note=name, status="note")
        store.write_note(name, text)
        for link in own_links(store, "target", key):
            if "document" in link["source"] and link["placed"] is True:
                list_source(store, link)
    concept["synthesized"] = sorted({*concept["synthesized"], *review["documents"]})
    accept_links(store, links, kept)
    accept_links(store, review["related"], related)


def reject_concept(store, review: dict, item: dict) -> None:
    concept = store.concepts[review["concept"]]
    if review["mode"] == "new":
        concept["status"] = "rejected"
    elif review["mode"] == "update":
        concept["synthesized"] = sorted({*concept["synthesized"], *review["documents"]})


def approve_places(store, review: dict, item: dict) -> None:
    """Give the notes the user ticked the field and topics they chose; nothing else."""
    rows = item.get("entries")
    if rows is None:
        rows = [{"id": key} for key in review["entries"]]
    if (
        not isinstance(rows, list)
        or any(not isinstance(row, dict) for row in rows)
        or not {row.get("id") for row in rows} <= set(review["entries"])
    ):
        raise VaultError("The review changed: reload it before deciding (entries)")
    offered = [organizing.known(store, value) for value in review["entries"].values()]
    about = {name: text for value in offered for name, text in value["about"].items()}
    for row in rows:
        note = organizing.note_of(store, row["id"])
        if note is None:
            continue  # Deleted meanwhile.
        # Any proposal of the review can be chosen for any of its entries.
        value = {**organizing.known(store, review["entries"][row["id"]]), "about": about}
        text = set_properties(store.notes[note], organizing.accept(store, value, row))
        if text != store.notes[note]:
            store.write_note(note, text)


# --- writing approved links ---------------------------------------------------------


def place_links(store) -> None:
    """Write every approved link whose two notes exist; the others wait for their note."""
    for link in store.state["links"].values():
        if link["placed"] is False:
            link["placed"] = place(store, link)


def own_links(store, end: str, concept: str) -> list[dict]:
    return [
        link
        for link in store.state["links"].values()
        if link.get("by") == "user" and link[end].get("concept") == concept
    ]


def lift_links(store, key: str, text: str) -> str:
    """Take the user's links out of a rumor that becomes a concept; they are written again
    in the section where every concept has them."""
    for link in own_links(store, "source", key):
        end = endpoint(store, link["target"])
        shorter = cut_link(text, end[0], link["relation"]) if end else None
        if link["placed"] is True and shorter is not None:
            text, link["placed"] = shorter, False
    return text


def explained(link: str, why: str) -> str:
    return f"- {link}: {one_line(why)}" if why else f"- {link}"


def endpoint(store, end: dict) -> tuple[str, str, str | None] | None:
    """The note, label and block of one end of a link, or None while there is no note."""
    if "concept" in end:
        concept = store.concepts[end["concept"]]
        return (concept["note"], concept["name"], None) if concept.get("note") else None
    identity = end["document"]
    if not store.available(identity):
        return None
    record = store.documents[identity]
    block = end.get("idea")
    visible = (
        block and record["kind"] != "personal" and has_block(store.notes[record["note"]], block)
    )
    return record["note"], record["label"], block if visible else None


def place(store, link: dict):
    source, target = link["source"], link["target"]
    for end in (source, target):
        record = store.documents.get(end.get("document"), {})
        gone = store.concepts.get(end.get("concept"), {}).get("status") in {"rejected", "removed"}
        if gone or (record.get("decision") == "rejected" and record["kind"] != "personal"):
            return "dropped"
    start, end = endpoint(store, source), endpoint(store, target)
    if start is None or end is None:
        return False
    note, label, _ = start
    text = store.notes[note]
    mark = relation_link(link["relation"], wikilink(*end))
    line = explained(mark, link["explanation"])
    if "concept" in source:
        # One line per pair of concepts, whichever of the two proposed it.
        if not (linked_in(text, end[0]) or linked_in(store.notes[end[0]], note)):
            text = append_line(text, SECTION_TITLES["related"], line)
    elif store.documents[source["document"]]["kind"] == "personal":
        # A link the user asks for is added even if the text already mentions the note.
        known = text.partition(CONNECTIONS)[2] if link.get("by") == "user" else text
        if not linked_in(known, end[0]):
            text = append_line(text, CONNECTIONS, line)
    else:
        record, block = store.documents[source["document"]], source["idea"]
        idea = store.ideas(source["document"]).get(block)
        if not has_block(text, block):
            if idea is None or block in record.get("shown", []):
                store.warn(f"{label}: a link was not added because its bullet was removed.")
                return "dropped"
            text = append_line(
                text,
                IDEAS,
                bullet(idea["text"], block, references(store, source["document"], idea)),
            )
            record["shown"] = sorted({*record.get("shown", []), block})
        text = insert_link(text, block, end[0], mark)
    if text != store.notes[note]:
        store.write_note(note, text)
    if "concept" in target and "document" in source and MANAGED_START in store.notes[end[0]]:
        list_source(store, link)
    return True


def list_source(store, link: dict) -> None:
    """Name the document of a link among the relevant literature of its concept."""
    start, concept = endpoint(store, link["source"]), endpoint(store, link["target"])
    if start is None or concept is None:
        return
    text, title = store.notes[concept[0]], SECTION_TITLES["literature"]
    if not linked_in(text.partition(title)[2].partition("\n## ")[0], start[0]):
        line = explained(wikilink(*start), link["explanation"])
        store.write_note(concept[0], append_line(text, title, line))
