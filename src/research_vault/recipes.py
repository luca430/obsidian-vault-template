"""Stage-scoped cache contracts. Bump only the algorithm contract being changed."""

from __future__ import annotations

from importlib.metadata import version
from inspect import getsource

from .agents import PROMPT_SUFFIX, SCHEMAS
from .storage import digest, file_hash, inside

# These explicit versions cover implementation changes, independently of role instructions.
VERSIONS = {
    "extraction": 4,
    "literature": 4,
    "overview": 1,
    "manuscript": 4,
    "concepts": 2,
    "linking": 3,
    "synthesis": 3,
    "maintenance": 3,
    "retrieval": 3,
    "consolidation": 1,
    "editing": 1,
}
NAMESPACES = {
    "literature": "document_summaries",
    "overview": "document_summaries",
    "manuscript": "document_summaries",
    "concepts": "concept_extraction",
    "linking": "relationship_proposals",
    "synthesis": "high_level_synthesis",
    "maintenance": "maintenance",
    "consolidation": "concept_consolidation",
    "editing": "revision_edits",
}


# OCR run settings change only pages lacking native text. Summaries depend on them only
# through documents that had such pages (see document_recipe); the threshold deciding
# which pages lack text can affect any document and stays in every summary recipe.
OCR_RUN_SETTINGS = ("enabled", "executable", "language", "dpi", "timeout_seconds")


def needs_ocr(page_processing) -> bool:
    """Whether recorded page coverage shows a page that was OCR'd or lacked native text."""
    return any(
        isinstance(page, dict)
        and (page.get("extraction_status") == "ocr" or page.get("incomplete"))
        for page in page_processing or []
    )


def document_recipe(config, recipe, page_processing):
    """A document's summary recipe, including OCR run settings only when its pages need OCR."""
    if not needs_ocr(page_processing):
        return recipe
    return digest([recipe, {k: config.ocr[k] for k in OCR_RUN_SETTINGS}])


def _without_ocr_run_settings(config):
    from dataclasses import replace

    ocr = {k: v for k, v in config.data.get("ocr", {}).items() if k not in OCR_RUN_SETTINGS}
    return replace(config, data={**config.data, "ocr": ocr})


def stage_recipe(config, stage, provider=None, *, legacy=False):
    if stage == "extraction":
        from .sources import pdf

        return digest([VERSIONS[stage], getsource(pdf), version("PyMuPDF"), config.ocr])
    if stage == "retrieval":
        return digest(
            [
                VERSIONS[stage],
                {
                    k: config.processing(k)
                    for k in (
                        "graph_neighbors",
                        "graph_fragment_chars",
                        "retrieval_passages",
                        "passage_chars",
                        "candidate_terms",
                        "candidate_pool",
                    )
                },
            ]
        )
    # Legacy receipts predate recommended defaults; computing them with recommendations
    # would stop old caches from matching.
    selected, settings = config.runtime(stage, provider, recommended=False if legacy else None)
    return digest(
        {
            "algorithm": VERSIONS[stage],
            "schema": SCHEMAS[stage],
            "global_instructions": file_hash(inside(config.root, "AGENTS.md")),
            "role_instructions": file_hash(inside(config.root, f"agents/{stage}.md")),
            "model": {k: settings.get(k) for k in ("model", "executable")},
            **(
                {"agent_configuration": settings, "prompt_version": digest(PROMPT_SUFFIX)}
                if not legacy
                else {}
            ),
            # Legacy receipts are imported only after current schema/provenance validation.
            **({"provider": selected, "adapter": 1} if selected != "codex" else {}),
            "chunking": {k: config.processing(k) for k in ("chunk_chars", "chunk_context_chars")}
            if stage in {"literature", "manuscript"}
            else {k: config.processing(k) for k in ("overview_chars", "chunk_context_chars")}
            if stage == "overview"
            else {},
            "upstream_extraction": stage_recipe(_without_ocr_run_settings(config), "extraction")
            if stage in {"literature", "overview", "manuscript"}
            else None,
        }
    )


def reasoning_recipe(config):
    return digest(
        [
            content_recipe(config, role)
            for role in ("concepts", "linking", "synthesis", "maintenance", "retrieval")
        ]
    )


def content_recipe(config, stage):
    """Scientific invalidation excludes run-time choices; inference receipts retain them."""
    if stage in {"extraction", "retrieval"}:
        return stage_recipe(config, stage)
    from dataclasses import replace

    # Recommended per-agent models are run-time choices too: they stay out of the
    # scientific contract, so changing them never reprocesses completed notes.
    data = {**config.data, "codex": {}, "claude": {}, "llm": {"recommended_defaults": False}}
    return stage_recipe(replace(config, data=data, provider_override=None), stage)
