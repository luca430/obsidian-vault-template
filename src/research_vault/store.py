"""What the tool remembers between runs: readings, reviews and approved links.

The notes hold the knowledge; this private state only lets later runs find connections
and never ask twice. Everything a step changes is committed together with it.
"""

from __future__ import annotations

import json
from copy import deepcopy

from .entries import heading, names, normalized_name, properties, read_notes
from .storage import VaultError, commit, digest, frontmatter, inside, read_json

STATE = ".pipeline/state.json"
SCHEMA = 3
READINGS, REVIEWS = ".pipeline/readings", ".pipeline/reviews"
# All of the user's registered works are one project: its chapters count as one work.
OWN_WORK = "own-work"
# Where the user keeps the map: see organizing.py.
FIELDS, TOPICS = "Fields", "Topics"


def initial_state() -> dict:
    return {
        "schema": SCHEMA,
        "identity": None,
        "server": None,
        "documents": {},
        "concepts": {},
        "vocabulary": {},
        "links": {},
        "rejected": [],
        "last_success": None,
        "last_report": None,
        "warnings": [],
    }


def load_state(root) -> dict:
    state = read_json(inside(root, STATE), initial_state())
    if not isinstance(state, dict) or state.get("schema") != SCHEMA:
        raise VaultError(
            "This vault's stored state has a form this tool cannot read. Restore "
            ".pipeline/state.json from a backup, or create a new vault."
        )
    required = initial_state()
    if any(
        not isinstance(state.get(k), type(required[k]))
        for k in ("documents", "concepts", "vocabulary", "links", "rejected", "warnings")
    ):
        raise VaultError("State structure is damaged; restore .pipeline/state.json from a backup")
    return state


def file_id(identity: str) -> str:
    return digest(identity)[:24]


class Store:
    def __init__(self, config, home=None):
        self.config, self.root = config, config.root
        self.state = deepcopy(load_state(self.root))
        if self.state["identity"] not in (None, config.identity):
            raise VaultError(
                "The Zotero library or collection changed. Use a new vault for another collection."
            )
        self.notes = read_notes(self.root)
        self._read = dict(self.notes)  # As found on disk, to notice edits made meanwhile.
        self.home = home  # Renders Home.md from this store when something is saved.
        self.changes: dict[str, str | None] = {}
        self._readings: dict[str, dict] = {}
        self.reviews = {}
        base = inside(self.root, REVIEWS)
        for path in sorted(base.glob("*.json")) if base.exists() else []:
            record = read_json(inside(self.root, f"{REVIEWS}/{path.name}"))
            if not isinstance(record, dict) or record.get("id") != path.stem:
                raise VaultError(f"Damaged review {path.name}; restore it from a backup")
            self.reviews[path.stem] = record
        self.locate_notes()

    # Shorthands for the parts of the state.
    @property
    def documents(self) -> dict:
        return self.state["documents"]

    @property
    def concepts(self) -> dict:
        return self.state["concepts"]

    def locate_notes(self) -> None:
        """Follow notes the user renamed or moved, by their id property."""
        by_id = {}
        for name, text in self.notes.items():
            identity = properties(text).get("id")
            if isinstance(identity, str):
                by_id.setdefault(identity, name)
        for identity, record in self.documents.items():
            if record["kind"] != "personal":
                record["note"] = by_id.get(identity, record["note"])
                self.follow_deletion(record)
        self.locate_concepts()

    def follow_deletion(self, record: dict) -> None:
        """A note the user deleted is not written again; one that reappears counts again."""
        exists = record["note"] in self.notes
        if record.get("decision") == "approved" and not exists:
            record.update(decision="rejected", deleted=True)
        elif record.get("deleted") and exists:
            record.update(decision="approved", deleted=False)

    def locate_concepts(self) -> None:
        """Match concept notes, including leads the user wrote, to known concepts."""
        found = {}
        for name, text in sorted(self.notes.items()):
            if not name.startswith("Concepts/"):
                continue
            meta = properties(text)
            title = heading(name, text)
            called = [title, name[len("Concepts/") : -3], *names(meta.get("aliases"))]
            keys = [normalized_name(c) for c in called if normalized_name(c)]
            identity = meta.get("id")
            key = (
                identity
                if identity in self.concepts
                else next(
                    (
                        k
                        for n in keys
                        if (k := self.state["vocabulary"].get(n)) not in (None, *found)
                    ),
                    identity if isinstance(identity, str) else "concept:" + file_id(name),
                )
            )
            if key in found:
                self.warn(f"{name} and {found[key]} are both notes on {title}.")
                continue
            found[key] = name
            if key not in self.concepts:
                # Its name was never compared with the concepts already known.
                self.concepts[key] = {"synthesized": [], "unmatched": True}
            record = self.concepts[key]
            record.update(
                name=title, note=name, status="lead" if meta.get("status") == "lead" else "note"
            )
            for n in keys:
                self.state["vocabulary"].setdefault(n, key)
        for key, record in self.concepts.items():
            if record.get("note") and key not in found:
                # The user deleted the note: the concept is not proposed again.
                record.update(note=None, status="removed")

    def warn(self, message: str) -> None:
        if message not in self.state["warnings"]:
            self.state["warnings"].append(message)

    # Notes and private files, buffered until save().
    def write_note(self, name: str, text: str) -> None:
        self.notes[name] = self.changes[name] = text

    def reading(self, identity: str) -> dict:
        if identity not in self._readings:
            name = f"{READINGS}/{file_id(identity)}.json"
            value = read_json(inside(self.root, name))
            if not isinstance(value, dict) or value.get("document") != identity:
                raise VaultError(f"The stored reading of {identity} is missing; read it again")
            self._readings[identity] = value
        return self._readings[identity]

    def write_reading(self, identity: str, value: dict) -> None:
        self._readings[identity] = value = {"document": identity, **value}
        self.changes[f"{READINGS}/{file_id(identity)}.json"] = json.dumps(
            value, ensure_ascii=False, indent=1
        )

    def write_review(self, record: dict) -> None:
        self.reviews[record["id"]] = record
        self.changes[f"{REVIEWS}/{record['id']}.json"] = json.dumps(
            record, ensure_ascii=False, indent=1
        )

    def pending(self, **match) -> list[dict]:
        return [
            r
            for r in self.reviews.values()
            if r["status"] == "pending" and all(r.get(k) == v for k, v in match.items())
        ]

    # Documents that take part in connections.
    def read_documents(self) -> dict[str, dict]:
        return {
            k: r
            for k, r in self.documents.items()
            if r.get("status") == "read" and r.get("decision") != "rejected"
        }

    def ideas(self, identity: str) -> dict[str, dict]:
        return {i["id"]: i for i in self.reading(identity)["ideas"]}

    def available(self, identity: str) -> bool:
        """Whether other notes can link to this document now."""
        record = self.documents.get(identity)
        return bool(
            record
            and record["note"] in self.notes
            and (record["kind"] == "personal" or record.get("decision") == "approved")
        )

    def names_of(self, key: str) -> list[str]:
        """Every spelling of a concept that appeared in the readings, for matching."""
        return sorted(n for n, k in self.state["vocabulary"].items() if k == key)

    def concept_of(self, name: str) -> str | None:
        return self.state["vocabulary"].get(normalized_name(name))

    def uses(self) -> dict[str, dict[str, list[str]]]:
        """concept -> document -> the ideas of that document that involve it."""
        result: dict[str, dict[str, list[str]]] = {}
        for identity in self.read_documents():
            for idea in self.reading(identity)["ideas"]:
                for key in dict.fromkeys(filter(None, map(self.concept_of, idea["concepts"]))):
                    result.setdefault(key, {}).setdefault(identity, []).append(idea["id"])
        # Linking an idea to a concept says that it involves the concept.
        for link in self.state["links"].values():
            identity, idea = link["source"].get("document"), link["source"].get("idea")
            key = link["target"].get("concept")
            if not uses_concept(link):
                continue
            if identity in self.read_documents() and idea in self.ideas(identity):
                known = result.setdefault(key, {}).setdefault(identity, [])
                if idea not in known:
                    known.append(idea)
        return result

    def works(self, identities) -> set[str]:
        return {self.documents[i]["work"] for i in identities}

    def shelf(self, folder: str) -> dict[str, str]:
        """The user's fields or topics: note path -> title."""
        return {
            name: heading(name, text)
            for name, text in sorted(self.notes.items())
            if name.startswith(f"{folder}/")
        }

    def save(self) -> None:
        self.state["identity"] = self.config.identity
        self.changes[STATE] = json.dumps(self.state, ensure_ascii=False, indent=1)
        if self.home:
            self.changes["Home.md"] = self.home(self)
        for name in self.changes:
            if name in self.notes and self.on_disk(name) != self._read.get(name):
                raise VaultError(f"{name} was edited meanwhile; nothing was changed, try again")
        commit(self.root, self.changes)
        self._read.update({n: self.notes[n] for n in self.changes if n in self.notes})
        self.changes = {}

    def on_disk(self, name: str) -> str | None:
        path = inside(self.root, name)
        return path.read_text(encoding="utf-8").replace("\r\n", "\n") if path.exists() else None


def uses_concept(link: dict) -> bool:
    """Whether this is a link by which the user said that an idea involves a concept."""
    return link.get("by") == "user" and link["placed"] is True and "concept" in link["target"]


def status_of(state: dict, pending: list) -> str:
    report = state.get("last_report")
    if not report:
        return "not_started"
    if report.get("status") == "failed":
        return "failed"
    if not report.get("complete"):
        return "incomplete_resumable"
    return "completed_reviews_pending" if pending else "up_to_date"


def body(text: str) -> str:
    """A note's text without its properties."""
    try:
        return frontmatter(text)[1]
    except VaultError:
        return text
