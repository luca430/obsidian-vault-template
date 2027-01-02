"""The generated status section of Home.md: what happened and what to do next."""

from __future__ import annotations

from .entries import plain
from .store import status_of

STATUS_LABELS = {
    "not_started": "Not started",
    "up_to_date": "Up to date",
    "completed_reviews_pending": "Waiting for your review",
    "incomplete_resumable": "Incomplete; Update continues where it stopped",
    "failed": "Failed",
}


def next_step(store) -> str:
    status = status_of(store.state, store.pending())
    if status == "not_started":
        return "Open Project Setup, choose your papers, then press Update."
    if status == "failed":
        return "Read the message in the Research sidebar, fix the cause, then press Update again."
    if store.pending():
        return "Decide the pending reviews (Research Vault: Open Reviews)."
    if status == "incomplete_resumable":
        return "Press Update again; finished work is kept."
    return "Explore the Research Log. Press Update after adding papers or writing notes."


def counts(store) -> dict:
    documents = store.documents.values()

    def approved(kind):
        return sum(r["kind"] == kind and r.get("decision") == "approved" for r in documents)

    return {
        "papers": approved("literature"),
        "works": approved("manuscript"),
        "concepts": sum(c["status"] == "note" for c in store.concepts.values()),
        "leads": sum(c["status"] == "lead" for c in store.concepts.values()),
        "links": sum(link["placed"] is True for link in store.state["links"].values()),
        "waiting_links": sum(link["placed"] is False for link in store.state["links"].values()),
        "reviews": len(store.pending()),
        "problems": sum(bool(r.get("error")) for r in documents),
        "source_changed": sum(bool(r.get("source_changed")) for r in documents),
    }


def render(store) -> str:
    n = counts(store)
    report = store.state.get("last_report") or {}
    status = status_of(store.state, store.pending())
    question = plain(store.config.main_question)
    lines = [
        *([f"**Main question:** {question}", ""] if question else []),
        f"**Status:** {STATUS_LABELS[status]}",
        "",
        f"**Next step:** {next_step(store)}",
        "",
        f"- Papers: {n['papers']}",
        f"- Own works: {n['works']}",
        f"- Concepts: {n['concepts']}",
        f"- Rumors to explore: {n['leads']}",
        f"- Links written: {n['links']}",
        f"- Reviews waiting: {n['reviews']}",
    ]
    if n["waiting_links"]:
        lines.append(f"- Approved links waiting for the other note: {n['waiting_links']}")
    if n["source_changed"]:
        lines.append(f"- Sources changed since they were read: {n['source_changed']}")
    if n["problems"]:
        lines.append(f"- Documents that could not be read: {n['problems']}")
    if report.get("completed_at"):
        lines += ["", f"Last update: {report['completed_at']}"]
    return "\n".join(lines)
