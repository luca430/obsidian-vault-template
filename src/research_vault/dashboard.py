"""The generated status section of Home.md, organized by the three operations.

Summarize, Find Concepts and Links, and Tidy Vault each get their counts and last run;
a status line and one suggested next step come first. Pure text rendering: the
pipeline supplies the counts.
"""

from __future__ import annotations

OPERATIONS = {
    "summaries": "Summarize",
    "links": "Find Concepts and Links",
    "tidy": "Tidy Vault",
    "all": "Full run",
    "apply": "Apply reviewed changes",
}
STATUS_LABELS = {
    "not_started": "Not started",
    "running": "Running",
    "up_to_date": "Up to date",
    "completed_reviews_pending": "Completed, reviews pending",
    "completed_with_limitations": "Completed with limitations",
    "links_pending": "Summaries done; concepts and links pending",
    "incomplete_resumable": "Incomplete, resumable",
    "failed": "Failed",
}


def coverage(record: dict) -> str:
    return record.get("completeness", "complete" if record.get("processed") else "metadata_only")


def last_run(state: dict, stage: str) -> str:
    run = (state.get("last_runs") or {}).get(stage)
    if not run:
        return "never"
    outcome = "failed" if run.get("failed") else "complete" if run.get("complete") else "incomplete"
    return f"{run['at']} ({outcome})"


def next_step(status: str, state: dict, pending: dict, approved: int, links_pending: bool) -> str:
    report = state.get("last_report") or {}
    operation = OPERATIONS.get(report.get("stage", "all"), "Full run")
    if status == "running":
        return "Wait for the current run to finish, or interrupt it from the Research sidebar."
    if status == "not_started":
        return "Add references to the Zotero collection, then run Summarize."
    if status == "failed":
        return f"Check Status in the Research sidebar, fix the cause, then run {operation} again."
    if status == "incomplete_resumable":
        return f"Run {operation} again; it resumes where it stopped."
    if pending["claim"]:
        return "Review the summary drafts (Research: Open Reviews), then apply them."
    if links_pending:
        return "Run Find Concepts and Links."
    if any(pending.values()):
        return "Decide the pending reviews (Research: Open Reviews), then apply them."
    if approved:
        return "Apply the approved reviews."
    return (
        "Nothing pending. Run Summarize after adding papers, or Tidy Vault to revise notes "
        "and compare overlapping concepts."
    )


def render(
    state: dict,
    *,
    status: str,
    pending: dict,
    approved: int,
    links_pending: bool,
    running: str | None = None,
    error: bool = False,
) -> str:
    papers, works = state["papers"].values(), state["works"].values()
    records = [*papers, *works]
    summarized = [r for r in papers if r.get("processed")]
    overview = sum(coverage(r) == "summary_only" for r in summarized)
    manuscripts = sum(bool(r.get("processed")) for r in works)
    unfinished = sum(r.get("status") in {"pending", "running", "deferred"} for r in records)
    incomplete = sum(coverage(r) in {"partial", "metadata_only"} for r in summarized)
    report = state.get("last_report") or {}
    warnings = state.get("warnings", [])

    label = STATUS_LABELS.get(status, status)
    if running:
        label = f"Running — {running}"
    lines = [
        f"**Status:** {label}",
        "",
        f"**Next step:** {next_step(status, state, pending, approved, links_pending)}",
        "",
        "### Summarize",
        "",
        f"Last run: {last_run(state, 'summaries')}",
        "",
        f"- Zotero collection members: {len(state['membership'])}",
        f"- Papers summarized in depth: {len(summarized) - overview}",
        f"- Papers with a summary-only overview: {overview}",
        f"- Manuscripts summarized: {manuscripts}",
        f"- Skipped documents: {sum(r.get('status') == 'skipped' for r in records)}",
        f"- Unfinished documents: {unfinished}",
        f"- Failed documents: {sum(r.get('status') == 'failed' for r in records)}",
        f"- Summaries with incomplete coverage: {incomplete}",
        f"- Sources changed since their summary: {sum(bool(r.get('source_changed')) for r in records)}",
        f"- Summary drafts awaiting your review: {pending['claim']}",
        "",
        "### Find Concepts and Links",
        "",
        f"Last run: {last_run(state, 'links')}",
        "",
        "- Concepts and links: "
        + ("pending for new or changed notes" if links_pending else "up to date"),
        f"- Link reviews pending: {pending['link']}",
        f"- Concept decisions pending: {pending['consolidation']}",
        "",
        "### Tidy Vault",
        "",
        f"Last run: {last_run(state, 'tidy')}",
        "",
        f"- Revision suggestions pending: {pending['revision']}",
        "",
        "### Reviews",
        "",
        f"- Removal reviews pending: {pending['removal']}",
        f"- Approved, waiting to be applied: {approved}",
        f"- Archived reviews: {sum(bool(r.get('archived_at')) for r in state['proposals'].values())}",
    ]
    if report:
        operation = OPERATIONS.get(report.get("stage", "all"), "Full run")
        outcome = (
            "failed"
            if report.get("status") == "failed"
            else "complete"
            if report.get("complete")
            else "incomplete; see Status for details"
        )
        lines += [
            "",
            "### Last run",
            "",
            f"- {operation}: {outcome}",
            f"- Finished: {report.get('completed_at', 'unknown')}",
            f"- Completed operations: {report.get('completed_operations', 0)}",
            f"- Processing failures: {report.get('processing_failures', 0)}",
        ]
    if error:
        lines.append("- Last error: see .pipeline/logs/events.jsonl for details.")
    lines += ["", f"Warnings: {len(warnings)}"]
    lines += ["- " + w.replace("[[", "［［").replace("]]", "］］") for w in warnings]
    return "\n".join(lines)
