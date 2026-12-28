"""Reviews as the window shows them, and what the user's decisions write into notes.

Agents only ever add pending reviews. Notes change here alone, on an explicit decision,
and only by what that decision accepted.
"""

from __future__ import annotations

from collections import Counter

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
    generated_note,
    has_block,
    insert_link,
    linked_in,
    names,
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
    shown = {k: review[k] for k in ("id", "kind", "created_at")}
    if review["kind"] == "concept":
        concept = store.concepts[review["concept"]]
        return {
            **shown,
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
        "central_questions": [
            {"note": q, "title": title, "suggested": q in record.get("suggested_questions", [])}
            for q, title in store.questions().items()
        ],
        "topics": record.get("topics", []),
    }


def listing(store) -> dict:
    order = {"paper": 0, "links": 1, "concept": 2}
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
    selected.sort(key=lambda pair: pair[0]["kind"] == "concept")
    before = set(store.changes)
    for review, item in selected:
        approved = item["decision"] == "approved"
        if review["kind"] == "concept":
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


def byline(store, record: dict) -> str:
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
    questions = text_list(item, "central_questions", record.get("suggested_questions", []))
    if not set(questions) <= set(store.questions()):
        raise VaultError("A central question no longer exists; reload the reviews")
    topics = [plain(t) for t in text_list(item, "topics", record.get("topics", []))]
    managed = source_managed(
        record["title"],
        byline(store, record),
        reading["gist"],
        [
            bullet(i["text"], i["id"], references(store, identity, i))
            for i in reading["ideas"]
            if i["id"] in ideas
        ],
        reading["questions"],
        record.get("coverage", ""),
    )
    values = {
        "investigations": [f"[[{q.removesuffix('.md')}]]" for q in questions],
        "topics": topics,
    }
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
    record.update(decision="approved", shown=sorted(ideas), topics=topics)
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
                    **themes(store, review["documents"]),
                },
                managed,
            )
        else:
            # Developing a lead: the same note, so its name and every link to it stay.
            name, meta = concept["note"], properties(old)
            own = "\n".join(r for r in body(old).splitlines() if not r.startswith("# ")).strip()
            text = generated_note(
                {
                    **themes(store, review["documents"]),
                    **meta,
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
    concept["synthesized"] = sorted({*concept["synthesized"], *review["documents"]})
    accept_links(store, links, kept)
    accept_links(store, review["related"], related)


def reject_concept(store, review: dict, item: dict) -> None:
    concept = store.concepts[review["concept"]]
    if review["mode"] == "new":
        concept["status"] = "rejected"
    elif review["mode"] == "update":
        concept["synthesized"] = sorted({*concept["synthesized"], *review["documents"]})


def themes(store, documents: list[str]) -> dict:
    """A concept starts with the investigations and topics most common in its sources."""
    questions, topics = Counter(), Counter()
    for identity in documents:
        meta = properties(store.notes.get(store.documents[identity]["note"], ""))
        # The first investigation of a note is its main one.
        for rank, question in enumerate(names(meta.get("investigations"))):
            questions[question] += 1 / (rank + 1)
        topics.update(names(meta.get("topics")))
    return {
        "investigations": [q for q, _ in questions.most_common(2)],
        "topics": [t for t, _ in topics.most_common(2)],
    }


# --- writing approved links ---------------------------------------------------------


def place_links(store) -> None:
    """Write every approved link whose two notes exist; the others wait for their note."""
    for link in store.state["links"].values():
        if link["placed"] is False:
            link["placed"] = place(store, link)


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
    explained = f"- {mark}: {one_line(link['explanation'])}"
    if "concept" in source:
        # One line per pair of concepts, whichever of the two proposed it.
        if not (linked_in(text, end[0]) or linked_in(store.notes[end[0]], note)):
            text = append_line(text, SECTION_TITLES["related"], explained)
    elif store.documents[source["document"]]["kind"] == "personal":
        if not linked_in(text, end[0]):
            text = append_line(text, CONNECTIONS, explained)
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
        listed = store.notes[end[0]]
        literature = listed.partition(SECTION_TITLES["literature"])[2].partition("\n## ")[0]
        if not linked_in(literature, note):
            where = wikilink(*(endpoint(store, source) or start))
            store.write_note(
                end[0],
                append_line(
                    listed,
                    SECTION_TITLES["literature"],
                    f"- {where}: {one_line(link['explanation'])}",
                ),
            )
    return True
