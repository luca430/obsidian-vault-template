from __future__ import annotations

import shutil
import subprocess
from copy import deepcopy
from pathlib import Path

import pymupdf
import pytest
import yaml

from research_vault.config import Config
from research_vault.pipeline import Pipeline
from research_vault.storage import VaultError, digest, file_hash

REPO = Path(__file__).resolve().parents[1]


def write_pdf(
    path: Path, text: str = "Synthetic scientific evidence about a shared mechanism."
) -> Path:
    document = pymupdf.open()
    page = document.new_page()
    page.insert_text((72, 72), text)
    document.save(path)
    document.close()
    return path


# The smallest request the linking agent accepts, and the fake agent's answer to it.
LINKING = {
    "focus": {"title": "", "kind": "literature", "ideas": []},
    "candidates": [],
    "concepts": [],
}
NO_LINKS = {"links": []}


class FakeZotero:
    server = "synthetic-instance"

    def __init__(self):
        self.items = {}
        self.fail = False

    def snapshot(self):
        if self.fail:
            raise VaultError("Synthetic Zotero connectivity failure")
        return deepcopy(self.items)

    def paper(self, key, attachments=(), version=1, **fields):
        files = [
            {
                "key": k,
                "path": str(p),
                "sha256": file_hash(p),
                "classification": role,
                "metadata": {"key": k, "data": {"itemType": "attachment"}},
            }
            for k, p, role in attachments
        ]
        metadata = {
            "key": key,
            "version": version,
            "data": {"key": key, "itemType": "journalArticle", "title": "Synthetic item", **fields},
        }
        self.items[key] = {
            "metadata": metadata,
            "attachments": files,
            "annotations": [],
            "fingerprint": digest([metadata, files]),
        }


class FakeAgent:
    """Answers like an agent, from what a test declares for each document title."""

    def __init__(self):
        self.calls = []
        self.ideas = {}  # title -> [(text, [concept names], core)]
        self.links = []  # (words of the source idea, words of the target, relation)
        self.synonyms = {}  # new name -> preferred name
        self.places = {}  # title -> (field, [topics]), by name
        self.topics = ["Synthetic topic"]  # of every other entry
        self.fail_role = None
        self.error = VaultError("Synthetic agent failure")
        self.callback = None

    def roles(self, since=0):
        return [role for role, _ in self.calls[since:]]

    def run(self, role, payload):
        self.calls.append((role, deepcopy(payload)))
        if self.callback:
            self.callback(role, payload)
        if self.fail_role == role:
            raise self.error
        return getattr(self, role)(payload)

    def literature(self, payload):
        title = payload["metadata"]["title"]
        page = payload["pages"][0]
        quote = page["text"].strip().splitlines()[-1]
        evidence = [{"source": page["source"], "locator": page["locator"], "quote": quote}]
        declared = self.ideas.get(title, [(f"{title} states a result.", ["shared notion"], True)])
        return {
            "title": title,
            "gist": f"Gist of {title}.",
            "ideas": [
                {"text": text, "concepts": concepts, "core": core, "evidence": evidence}
                for text, concepts, core in declared
            ],
            "questions": ["What remains open?"],
        }

    overview = manuscript = literature

    def selection(self, payload):
        return {
            "title": payload["titles"][0],
            "gist": "Gist of the whole.",
            "core": [payload["ideas"][0]["id"]],
            "questions": [q["id"] for q in payload["questions"][:1]],
        }

    def vocabulary(self, payload):
        known = {k["name"]: k["id"] for k in payload["known"]}
        rows = []
        for new in payload["new"]:
            name = self.synonyms.get(new["name"], new["name"])
            rows.append({"name": new["name"], "concept": known.get(name, name)})
        return {"assignments": rows}

    def linking(self, payload):
        targets = [(c["id"], c["text"]) for c in payload["candidates"]] + [
            (c["id"], c["name"]) for c in payload["concepts"]
        ]
        return {
            "links": [
                {
                    "source": idea["id"],
                    "target": target,
                    "relation": relation,
                    "explanation": f"Because {relation}.",
                }
                for source_words, target_words, relation in self.links
                for idea in payload["focus"]["ideas"]
                if source_words in idea["text"]
                for target, text in targets
                if target_words in text
            ]
        }

    def organizing(self, payload):
        """Uses the id of what was supplied and describes what is new, as instructed."""
        ids = {row["name"]: row["id"] for key in ("fields", "topics") for row in payload[key]}
        entries, new = [], {"fields": {}, "topics": {}}
        for entry in payload["entries"]:
            field, topics = self.places.get(entry["title"], ("", self.topics))
            for key, names in (("fields", [field] if field else []), ("topics", topics)):
                new[key].update({n: f"About {n}." for n in names if n not in ids})
            entries.append(
                {
                    "id": entry["id"],
                    "field": ids.get(field, field),
                    "topics": [ids.get(t, t) for t in topics],
                }
            )
        return {
            **{
                f"new_{key}": [{"name": n, "about": a} for n, a in rows.items()]
                for key, rows in new.items()
            },
            "entries": entries,
        }

    def concepts(self, payload):
        ids = [i["id"] for i in payload["ideas"]]
        own = [i["id"] for i in payload["ideas"] if i["kind"] != "literature"]
        return {
            "definition": [{"text": f"{payload['name']} is defined here.", "sources": ids}],
            "equations": [{"text": "It obeys $a = b$.", "sources": ids[:1]}],
            "assumptions": [],
            "properties": [],
            "applications": [{"text": "Used in the project.", "sources": own}] if own else [],
            "uses": [{"idea": i, "relation": "applies", "explanation": "Uses it."} for i in ids],
            "related": [],
        }


@pytest.fixture
def vault(tmp_path):
    root = tmp_path / "vault"
    root.mkdir()
    shutil.copy(REPO / "AGENTS.md", root / "AGENTS.md")
    shutil.copy(REPO / ".vault-defaults/Home.md", root / "Home.md")
    shutil.copytree(REPO / "agents", root / "agents")
    for folder in ("Literature", "Concepts", "My Work", "My Notes", "Fields", "Topics"):
        (root / folder).mkdir()
    source = tmp_path / "sources"
    source.mkdir()
    (root / "config.yaml").write_text(
        yaml.safe_dump(
            {
                "zotero": {"collection_key": "COLLECT1"},
                "source_roots": [str(source)],
                "literature": {"include_new": True},
            }
        )
    )
    z, agent = FakeZotero(), FakeAgent()
    return root, source, z, agent, Pipeline(Config.load(root), z, agent)


def configure(root, **sections):
    data = yaml.safe_load((root / "config.yaml").read_text())
    data.update(sections)
    (root / "config.yaml").write_text(yaml.safe_dump(data))
    return Config.load(root)


def add_paper(vault, number, title, year=2000, text=None, author=None):
    """A Zotero item PAPER00n with one PDF."""
    _, source, z, _, _ = vault
    path = write_pdf(source / f"p{number}.pdf", text or f"Evidence of {title}.")
    z.paper(
        f"PAPER{number:03}",
        [(f"PDF{number:05}", path, "main")],
        title=title,
        date=str(year),
        creators=[{"creatorType": "author", "lastName": author or f"Author{number}"}],
    )
    return path


def approve(pipeline, **choice):
    """Approve every pending review, as the review window does; return their ids."""
    ids = [r["id"] for r in pipeline.reviews()["reviews"]]
    if ids:
        pipeline.decide({"decisions": [{"id": i, "decision": "approved", **choice} for i in ids]})
    return ids


def git_init(root):
    def git(*args):
        subprocess.run(["git", *args], cwd=root, check=True, capture_output=True)

    git("init", "-q")
    (root / ".gitignore").write_text(
        "Literature/\nConcepts/\nMy Work/\nMy Notes/\nFields/\nTopics/\n.pipeline/\nHome.md\n"
    )
    git("add", ".")
    git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "start")
