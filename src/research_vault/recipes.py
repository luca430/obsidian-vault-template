"""Stage-scoped cache contracts. Bump only the algorithm contract being changed."""

from __future__ import annotations

from importlib.metadata import version
from inspect import getsource

from .agents import PROMPT_SUFFIX, SCHEMAS
from .storage import digest, file_hash, inside

# These explicit versions cover implementation changes, independently of role instructions.
VERSIONS = {
    "extraction": 5,
    "literature": 5,
    "overview": 2,
    "manuscript": 5,
    "selection": 1,
    "vocabulary": 1,
    "linking": 5,
    "concepts": 4,
    "organizing": 1,
}
NAMESPACES = {
    "literature": "readings",
    "overview": "readings",
    "manuscript": "readings",
    "selection": "selections",
    "vocabulary": "vocabulary",
    "linking": "links",
    "concepts": "concepts",
    "organizing": "maps",
}


# OCR run settings change only pages lacking native text, so they stay out of the reading
# recipe; the threshold deciding which pages lack text can affect any document.
OCR_RUN_SETTINGS = ("enabled", "executable", "language", "dpi", "timeout_seconds")


def _without_ocr_run_settings(config):
    from dataclasses import replace

    ocr = {k: v for k, v in config.data.get("ocr", {}).items() if k not in OCR_RUN_SETTINGS}
    return replace(config, data={**config.data, "ocr": ocr})


def stage_recipe(config, stage, provider=None):
    if stage == "extraction":
        from .sources import pdf

        return digest([VERSIONS[stage], getsource(pdf), version("PyMuPDF"), config.ocr])
    selected, settings = config.runtime(stage, provider)
    return digest(
        {
            "algorithm": VERSIONS[stage],
            "schema": SCHEMAS[stage],
            "global_instructions": file_hash(inside(config.root, "AGENTS.md")),
            "role_instructions": file_hash(inside(config.root, f"agents/{stage}.md")),
            "model": {k: settings.get(k) for k in ("model", "executable")},
            "agent_configuration": settings,
            "prompt_version": digest(PROMPT_SUFFIX),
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


def content_recipe(config, stage):
    """Scientific invalidation excludes run-time choices; inference receipts retain them."""
    if stage == "extraction":
        return stage_recipe(config, stage)
    from dataclasses import replace

    # Recommended per-agent models are run-time choices too: they stay out of the
    # scientific contract, so changing them never reprocesses completed notes.
    data = {**config.data, "codex": {}, "claude": {}, "llm": {"recommended_defaults": False}}
    return stage_recipe(replace(config, data=data, provider_override=None), stage)
