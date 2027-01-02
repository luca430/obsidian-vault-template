"""Finding connections between readings; everything found here is only a proposal.

1. vocabulary: decide which concept names mean the same notion, once per name.
2. linking: relate each new document to the ideas and concepts already known.
3. concepts: a notion used by enough different works is proposed as a note of its own.

Counting works over one shared vocabulary, instead of counting approved links, is what
lets a notion surface even when no single pair of papers was ever linked.
"""

from __future__ import annotations

import math
import re
from collections import Counter

from .agents import CONCEPT_SECTIONS, fits
from .entries import MANAGED_START, SECTION_TITLES, normalized_name
from .inference_errors import AllowanceExhausted, AuthenticationError, RateLimited
from .storage import VaultError, digest, now
from .store import body, file_id

VOCABULARY_BATCH = 200
# Failures of the provider rather than of one request: nothing else can succeed now.
BLOCKING = (AllowanceExhausted, AuthenticationError, RateLimited)
KIND_LABELS = {"literature": "literature", "manuscript": "own work", "personal": "personal note"}
STOPWORDS = frozenset(
    "the and for with this that from are can not its which when into has have than then only "
    "between under over their such each does any all but also where one two using used".split()
)


def words(text: str) -> set[str]:
    return {w for w in re.findall(r"[^\W\d_]{3,}", normalized_name(text)) if w not in STOPWORDS}


# --- 1. one vocabulary --------------------------------------------------------------


def match_leads(store, processor) -> None:
    """A lead may be a notion already met in the documents under another name."""
    for key in [k for k, c in store.concepts.items() if c.get("unmatched")]:
        concept = store.concepts[key]
        ids = {
            f"k{i}": k
            for i, k in enumerate(
                (k for k, c in store.concepts.items() if k != key and not c.get("note")), 1
            )
        }
        payload = {
            "known": [
                {"id": i, "name": store.concepts[k]["name"], "aliases": store.names_of(k)}
                for i, k in ids.items()
            ],
            "new": [
                {"name": concept["name"], "example": body(store.notes[concept["note"]])[:1500]}
            ],
        }
        if ids and fits(processor.config, "vocabulary", payload):
            answer = processor.run("vocabulary", payload)["assignments"]
            same = ids.get(answer[0]["concept"]) if len(answer) == 1 else None
            if same:
                for name in store.names_of(same):
                    store.state["vocabulary"][name] = key
                for review in store.pending(concept=same):
                    store.write_review({**review, "status": "withdrawn"})
                del store.concepts[same]
        concept.pop("unmatched")
        store.save()


def unify_vocabulary(store, processor) -> None:
    vocabulary = store.state["vocabulary"]
    new: dict[str, dict] = {}
    for identity in store.read_documents():
        for idea in store.reading(identity)["ideas"]:
            for name in idea["concepts"]:
                key = normalized_name(name)
                if key and key not in vocabulary:
                    new.setdefault(key, {"name": name, "example": idea["text"]})
    pending = list(new.items())
    while pending:
        batch, pending = pending[:VOCABULARY_BATCH], pending[VOCABULARY_BATCH:]
        ids = {f"k{i}": key for i, key in enumerate(store.concepts, 1)}
        known = [
            {"id": i, "name": store.concepts[key]["name"], "aliases": store.names_of(key)}
            for i, key in ids.items()
        ]
        payload = {"known": known, "new": [value for _, value in batch]}
        if not fits(processor.config, "vocabulary", payload):
            wanted = set().union(*(words(key) for key, _ in batch))
            payload["known"] = [
                k for k in known if any(words(n) & wanted for n in [k["name"], *k["aliases"]])
            ]
        result = processor.run("vocabulary", payload)
        chosen = {normalized_name(a["name"]): a["concept"] for a in result["assignments"]}
        for key, value in batch:
            # A name the agent left out stands for itself: an omission never merges notions.
            concept = chosen.get(key, value["name"])
            target = ids.get(concept) or vocabulary.get(normalized_name(concept))
            if target is None:
                target = "concept:" + file_id(normalized_name(concept) or key)
                store.concepts.setdefault(
                    target,
                    {"name": concept, "note": None, "status": "candidate", "synthesized": []},
                )
                vocabulary.setdefault(normalized_name(concept) or key, target)
            vocabulary[key] = target
        store.save()


# --- 2. links of one document -------------------------------------------------------


def shared_hubs(store, uses, threshold) -> set[str]:
    return {
        key
        for key, documents in uses.items()
        if store.concepts[key].get("note") or len(store.works(documents)) >= threshold
    }


def candidate_ideas(store, focus: str, limit: int) -> list[tuple[str, dict]]:
    """Ideas of other works most likely to connect, by shared notions and rare words."""
    work = store.documents[focus]["work"]
    others = [
        (identity, idea)
        for identity, record in store.read_documents().items()
        if record["work"] != work and record.get("linked")
        for idea in store.reading(identity)["ideas"]
    ]
    if len(others) <= limit:
        return others

    def features(idea):
        concepts = {k for k in map(store.concept_of, idea["concepts"]) if k}
        return concepts | words(idea["text"])

    described = [(identity, idea, features(idea)) for identity, idea in others]
    frequency = Counter(f for _, _, found in described for f in found)
    total = len(described)

    def weight(feature):
        # A shared notion says more than a shared word.
        rarity = math.log(1 + total / frequency[feature])
        return rarity * (3 if feature.startswith("concept:") else 1)

    ranked: list[list[tuple[float, int]]] = []
    for idea in store.reading(focus)["ideas"]:
        own = features(idea)
        scores = [
            (sum(map(weight, own & found)) / math.sqrt(len(found) + 1), n)
            for n, (_, _, found) in enumerate(described)
            if own & found
        ]
        ranked.append(sorted(scores, key=lambda s: (-s[0], s[1])))
    # Round-robin over the focus ideas, so each of them gets its best candidates.
    chosen: dict[int, None] = {}
    for depth in range(max(map(len, ranked), default=0)):
        for scores in ranked:
            if depth < len(scores) and len(chosen) < limit:
                chosen.setdefault(scores[depth][1])
    return [others[n] for n in chosen]


def pair_key(source: str, target: str, relation: str) -> list[str]:
    """What a rejected link was about, whatever its wording."""
    return [*sorted([source, target]), relation]


def users_links(store) -> set[tuple]:
    """What the user already linked; agents do not propose it again."""
    return {
        tuple(
            pair_key(
                link["source"].get("document") or link["source"]["concept"],
                link["target"].get("document") or link["target"]["concept"],
                link["relation"],
            )
        )
        for link in store.state["links"].values()
        if link.get("by") == "user" and link["placed"] in (True, False)
    }


def link_document(store, processor, focus: str, uses: dict, hubs: set[str]) -> list[dict]:
    """Ask for the links of one document."""
    record = store.documents[focus]
    ideas = store.ideas(focus)
    limit = processor.config.processing("link_candidates")
    noted = {
        f"C{n}": key
        for n, key in enumerate((k for k, c in store.concepts.items() if c.get("note")), 1)
    }
    while True:
        candidates = {
            f"I{n}": pair for n, pair in enumerate(candidate_ideas(store, focus, limit), 1)
        }
        payload = {
            **processor.config.question_payload(),
            "focus": {
                "title": record["title"],
                "kind": KIND_LABELS[record["kind"]],
                "ideas": [
                    {"id": k, "text": i["text"], "concepts": i["concepts"]}
                    for k, i in ideas.items()
                ],
            },
            "candidates": [
                {
                    "id": n,
                    "text": idea["text"],
                    "from": store.documents[identity]["label"],
                    "kind": KIND_LABELS[store.documents[identity]["kind"]],
                }
                for n, (identity, idea) in candidates.items()
            ],
            "concepts": [{"id": n, "name": store.concepts[k]["name"]} for n, k in noted.items()],
            "shared_concepts": sorted(store.concepts[k]["name"] for k in hubs),
        }
        if limit <= 10 or fits(processor.config, "linking", payload):
            break
        limit //= 2
    result = processor.run("linking", payload)
    links, seen = [], set()
    # A changed personal note keeps its approved links; they are not proposed again.
    linked = {
        link["target"].get("concept") or link["target"]["document"]
        for link in store.state["links"].values()
        if record["kind"] == "personal" and link["source"].get("document") == focus
    }
    own = users_links(store)
    for link in result["links"]:
        if link["source"] not in ideas:
            continue
        if link["target"] in noted:
            target = {"concept": noted[link["target"]]}
        elif link["target"] in candidates:
            identity, idea = candidates[link["target"]]
            target = {"document": identity, "idea": idea["id"]}
        else:
            continue  # An id that was not supplied names nothing.
        other = target.get("concept") or target["document"]
        key = (link["source"], other)
        if other in linked or tuple(pair_key(focus, other, link["relation"])) in own:
            continue
        if key in seen or pair_key(focus, other, link["relation"]) in store.state["rejected"]:
            continue
        seen.add(key)
        links.append(
            {
                "id": digest([focus, link["source"], target, link["relation"]])[:24],
                "source": {"document": focus, "idea": link["source"]},
                "target": target,
                "relation": link["relation"],
                "explanation": link["explanation"],
            }
        )
    return links


def propose_document(store, focus: str, links: list[dict]) -> None:
    """One review per document: its ideas together with the links found for them.

    Links found later, because the first search failed, join the waiting review or form
    one of their own.
    """
    record = store.documents[focus]
    waiting = store.pending(document=focus)
    if waiting:
        store.write_review({**waiting[0], "links": [*waiting[0]["links"], *links]})
        return
    only_links = record["kind"] == "personal" or record.get("decision") == "approved"
    if only_links and not links:
        return
    store.write_review(
        {
            "id": digest([focus, record["source"], now(), len(store.reviews)])[:24],
            "kind": "links" if only_links else "paper",
            "status": "pending",
            "created_at": now(),
            "number": len(store.reviews),
            "document": focus,
            "links": links,
        }
    )
    if not only_links:
        record["decision"] = "pending"


# --- 3. concept notes ---------------------------------------------------------------


def propose_concepts(store, processor, uses: dict) -> list[str]:
    """Draft a note for each notion that earned one, and additions to existing notes."""
    threshold = processor.config.processing("concept_threshold")
    errors = []
    waiting = {r["concept"] for r in store.pending(kind="concept")}
    ready = []
    for key, documents in sorted(uses.items(), key=lambda u: store.concepts[u[0]]["name"]):
        concept = store.concepts[key]
        status = concept["status"]
        if key in waiting:
            continue
        # A lead is a notion the user asked about: one document is enough to develop it.
        if (status == "candidate" and len(store.works(documents)) >= threshold) or status == "lead":
            ready.append((key, "lead" if status == "lead" else "new", documents))
        elif status == "note" and MANAGED_START in store.notes[concept["note"]]:
            added = {d: i for d, i in documents.items() if d not in concept["synthesized"]}
            if added:
                ready.append((key, "update", added))
    for key, mode, documents in ready:
        concept = store.concepts[key]
        evidence = digest([mode, sorted((d, i) for d, i in documents.items())])
        if concept.get("evaluated") == evidence:
            continue
        processor.progress("concepts", reason=concept["name"])
        try:
            propose_concept(store, processor, key, mode, documents, threshold, ready)
        except BLOCKING:
            raise
        except VaultError as exc:
            errors.append(f"Concept {concept['name']}: {exc}")
            continue
        concept["evaluated"] = evidence
        store.save()
    return errors


def propose_concept(store, processor, key, mode, documents, threshold, ready) -> None:
    concept = store.concepts[key]
    supplied = {
        f"{chr(65 + d % 26)}{d // 26 or ''}-{idea}": (identity, idea)
        for d, (identity, ideas) in enumerate(sorted(documents.items()))
        for idea in ideas
    }
    others = {
        f"C{n}": k
        for n, k in enumerate(
            dict.fromkeys(
                [
                    *(k for k, c in store.concepts.items() if c.get("note") and k != key),
                    *(k for k, _, _ in ready if k != key),
                ]
            ),
            1,
        )
    }
    payload = {
        **processor.config.question_payload(),
        "name": concept["name"],
        "aliases": store.names_of(key),
        "ideas": [
            {
                "id": n,
                "text": store.ideas(identity)[idea]["text"],
                "from": store.documents[identity]["label"],
                "kind": KIND_LABELS[store.documents[identity]["kind"]],
                "quote": store.ideas(identity)[idea]["evidence"][0]["quote"],
            }
            for n, (identity, idea) in supplied.items()
        ],
        "concepts": [{"id": n, "name": store.concepts[k]["name"]} for n, k in others.items()],
    }
    if mode == "update":
        payload["existing"] = body(store.notes[concept["note"]])
    result = processor.run("concepts", payload)
    own = {n for n, (d, _) in supplied.items() if store.documents[d]["kind"] != "literature"}
    sections, count = {}, 0
    for section in CONCEPT_SECTIONS:
        for statement in result[section]:
            sources = [s for s in dict.fromkeys(statement["sources"]) if s in supplied]
            if section == "applications":
                sources = [s for s in sources if s in own]
            if not sources:
                continue  # A statement without a supplied source is not from the documents.
            count += 1
            sections.setdefault(section, []).append(
                {
                    "id": f"s{count}",
                    "text": statement["text"],
                    "sources": [
                        {"document": supplied[s][0], "idea": supplied[s][1]} for s in sources
                    ],
                }
            )
    links, made = [], users_links(store)
    for use in result["uses"]:
        if use["idea"] in supplied and use["idea"] not in {u["n"] for u in links}:
            identity, idea = supplied[use["idea"]]
            pair = pair_key(identity, key, use["relation"])
            if pair in store.state["rejected"] or tuple(pair) in made:
                continue
            links.append(
                {
                    "n": use["idea"],
                    "id": digest([identity, idea, key, use["relation"]])[:24],
                    "source": {"document": identity, "idea": idea},
                    "target": {"concept": key},
                    "relation": use["relation"],
                    "explanation": use["explanation"],
                }
            )
    works = store.works(u["source"]["document"] for u in links)
    if mode == "new" and (len(works) < threshold or not sections):
        return  # Only mentioned in passing by some works; reconsidered with new readings.
    if mode == "update":
        # Links of these documents to the concept were already decided with their reviews.
        existing = {
            (v["source"].get("document"), v["target"].get("concept"))
            for v in store.state["links"].values()
        }
        links = [u for u in links if (u["source"]["document"], key) not in existing]
        if not sections and not links:
            concept["synthesized"] = sorted({*concept["synthesized"], *documents})
            return
    related = [
        {
            "id": digest([key, others[r["concept"]], "related"])[:24],
            "source": {"concept": key},
            "target": {"concept": others[r["concept"]]},
            "relation": r["relation"],
            "explanation": r["explanation"],
        }
        for r in {r["concept"]: r for r in result["related"]}.values()
        if r["concept"] in others
        and pair_key(key, others[r["concept"]], r["relation"]) not in store.state["rejected"]
        and tuple(pair_key(key, others[r["concept"]], r["relation"])) not in made
    ]
    store.write_review(
        {
            "id": digest([key, now(), len(store.reviews)])[:24],
            "kind": "concept",
            "status": "pending",
            "created_at": now(),
            "number": len(store.reviews),
            "concept": key,
            "mode": mode,
            "documents": sorted(documents),
            "sections": sections,
            "links": [{k: v for k, v in u.items() if k != "n"} for u in links],
            "related": related,
        }
    )
    if mode == "new":
        concept["status"] = "proposed"


assert set(CONCEPT_SECTIONS) <= set(SECTION_TITLES)
