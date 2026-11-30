"""Explicit configuration editing shared by CLI and Obsidian; no inference or research edits."""

from copy import deepcopy

import yaml

from .config import EFFORTS, RECOMMENDED, ROLES, RUNTIME_FIELDS, Config
from .provider_settings import provider_choices, validate_changed_profiles
from .settings_yaml import replace_yaml_field
from .storage import VaultError, atomic, digest, inside


def _read_config_text(path):
    return path.read_text(encoding="utf-8") if path.exists() else None


def inspect_settings(config, *, check_providers=False):
    path = inside(config.root, "config.yaml")
    text = _read_config_text(path)
    config = Config.load(config.root, allow_unconfigured=True)
    llm = config.data.get("llm", {})
    report = {
        "default_provider": llm.get("default_provider", "codex"),
        "recommended_defaults": llm.get("recommended_defaults", True),
        "recommended": RECOMMENDED,
        "plan_token": digest(text),
        "defaults": llm.get("defaults", {}),
        "agents": llm.get("agents", {}),
        "provider_defaults": {
            p: {k: v for k, v in config.data.get(p, {}).items() if k in RUNTIME_FIELDS}
            for p in ("codex", "claude")
        },
        **({"providers": provider_choices(config)} if check_providers else {}),
        "resolved_agents": {
            r: {
                "provider": config.runtime(r)[0],
                **{k: v for k, v in config.runtime(r)[1].items() if k in RUNTIME_FIELDS},
            }
            for r in ROLES
        },
        "efforts": {p: sorted(v) for p, v in EFFORTS.items()},
        "notice": "Changes apply to future tasks and explicit reprocessing. Completed scientific notes are retained. Model access is verified by provider responses; configured catalogs can enforce availability before requests.",
    }
    if _read_config_text(path) != text:
        raise VaultError("Configuration changed while loading agent settings. Try again.")
    return report


def save_settings(config, request):
    if not isinstance(request, dict) or set(request) - {
        "plan_token",
        "defaults",
        "agents",
        "default_provider",
        "recommended_defaults",
    }:
        raise VaultError("Invalid settings request")
    path = inside(config.root, "config.yaml")
    before = _read_config_text(path)
    if request.get("plan_token") != digest(before):
        raise VaultError("Configuration changed; reload agent settings before saving")
    data = deepcopy(config.data)
    llm = data.setdefault("llm", {})
    for key in ("default_provider", "defaults", "agents", "recommended_defaults"):
        if key in request:
            llm[key] = request[key]
    proposed = Config.load(config.root, data_override=data, allow_unconfigured=True)
    providers = provider_choices(proposed)
    validate_changed_profiles(config, proposed, providers)
    updated = replace_yaml_field(before, "llm", llm)
    # Validate the exact serialization too, before any file is replaced.
    actual = yaml.safe_load(updated)
    if actual != data:
        raise VaultError("Configuration serialization mismatch; save refused")
    if _read_config_text(path) != before:
        raise VaultError("Concurrent configuration edit; save refused")
    atomic(path, updated)
    return {**inspect_settings(proposed), "providers": providers}
