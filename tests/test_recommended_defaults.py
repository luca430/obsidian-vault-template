"""Recommended per-agent models apply beneath every explicit setting, per provider."""

from __future__ import annotations

import pytest
from test_pipeline import add_paper
from test_runtimes import mock_runtimes

from research_vault.config import RECOMMENDED, ROLES, Config
from research_vault.pipeline import Pipeline
from research_vault.recipes import content_recipe, reasoning_recipe
from research_vault.settings_service import inspect_settings, save_settings
from research_vault.storage import VaultError


def configured(vault, **llm):
    config = vault[-1].config
    return Config.load(config.root, data_override={**config.data, "llm": llm})


@pytest.mark.parametrize("provider", ["codex", "claude"])
def test_turning_on_a_provider_sets_every_agent_to_its_recommendation(vault, provider):
    config = configured(vault, default_provider=provider)
    for role in ROLES:
        selected, settings = config.runtime(role)
        expected = RECOMMENDED[provider][role]
        assert selected == provider
        assert settings["model"] == expected["model"]
        assert settings["reasoning_effort"] == expected["reasoning_effort"]
        assert settings.get("timeout_seconds", 600) == expected.get("timeout_seconds", 600)


def test_explicit_choices_always_win_over_recommendations(vault):
    config = configured(
        vault,
        default_provider="claude",
        defaults={"model": None, "reasoning_effort": None},
        agents={
            "linking": {"model": "claude-opus-5-5"},
            "synthesis": {"model": None, "reasoning_effort": None},
            "maintenance": {"provider": "codex"},
        },
    )
    # A global null is "no global choice"; agents keep their recommendations.
    assert config.runtime("literature")[1]["model"] == "claude-sonnet-5-5"
    # An agent's explicit model wins; its unset effort keeps the recommendation.
    assert config.runtime("linking")[1]["model"] == "claude-opus-5-5"
    assert config.runtime("linking")[1]["reasoning_effort"] == "high"
    # An agent's explicit null asks for the CLI default.
    assert config.runtime("synthesis")[1]["model"] is None
    assert config.runtime("synthesis")[1]["reasoning_effort"] is None
    # An agent on another provider follows that provider's recommendation.
    assert config.runtime("maintenance") == (
        "codex",
        {"model": "gpt-6-luna", "reasoning_effort": "low"},
    )
    globally = configured(vault, defaults={"model": "gpt-6.2-astra"})
    assert {globally.runtime(r)[1]["model"] for r in ROLES} == {"gpt-6.2-astra"}


def test_provider_level_model_disables_the_pair_and_timeouts_only_rise(vault):
    config = vault[-1].config
    data = {**config.data, "codex": {"model": "my-model", "timeout_seconds": 2400}}
    config = Config.load(config.root, data_override=data)
    settings = config.runtime("manuscript")[1]
    assert settings["model"] == "my-model" and "reasoning_effort" not in settings
    assert settings["timeout_seconds"] == 2400
    data["codex"] = {"timeout_seconds": 600}
    assert Config.load(config.root, data_override=data).runtime("manuscript")[1] == {
        "model": "gpt-6.2-sol",
        "reasoning_effort": "high",
        "timeout_seconds": 1800,
    }


def test_recommendations_can_be_turned_off(vault):
    config = configured(vault, default_provider="claude", recommended_defaults=False)
    assert all(config.runtime(r)[1] == {} for r in ROLES)
    with pytest.raises(VaultError, match="recommended_defaults"):
        configured(vault, recommended_defaults="yes")


def test_run_override_uses_the_override_providers_recommendation(vault):
    config = configured(vault, agents={"linking": {"model": "gpt-6.2-astra"}})
    assert config.runtime("linking")[1]["model"] == "gpt-6.2-astra"
    claude = config.with_provider("claude")
    assert claude.runtime("linking")[1]["model"] == "claude-sonnet-5-5"


def test_strict_catalog_without_the_recommended_model_skips_it(vault):
    catalog = {"codex": {"local-model": {"reasoning_efforts": ["low", "high"]}}}
    config = configured(vault, model_catalog=catalog)
    assert config.runtime("linking")[1] == {}
    listed = {"gpt-6.2-sol": {"reasoning_efforts": ["medium", "high"]}}
    config = configured(vault, model_catalog={"codex": listed})
    assert config.runtime("linking")[1]["model"] == "gpt-6.2-sol"
    assert "model" not in config.runtime("concepts")[1]


def test_switching_provider_or_recommendations_never_reprocesses(vault):
    root, _, z, agent, pipeline = vault
    add_paper(vault)
    assert pipeline.sync()["complete"]
    recipes = {r: content_recipe(pipeline.config, r) for r in ROLES}
    reasoning = reasoning_recipe(pipeline.config)
    for llm in ({"default_provider": "claude"}, {"recommended_defaults": False}):
        config = configured(vault, **llm)
        assert {r: content_recipe(config, r) for r in ROLES} == recipes
        assert reasoning_recipe(config) == reasoning
        report = Pipeline(config, z, agent).sync()
        assert report["complete"] and report["inference_operations"] == 0


def test_settings_report_exposes_and_saves_the_recommendation_switch(vault, tmp_path, monkeypatch):
    monkeypatch.setenv("CODEX_HOME", str(tmp_path / "codex-home"))
    mock_runtimes(vault, monkeypatch)
    config = vault[-1].config
    (config.root / "config.yaml").write_text(
        "zotero:\n  collection_key: COLLECT1\nsource_roots: []\n", encoding="utf-8"
    )
    config = Config.load(config.root)
    report = inspect_settings(config)
    assert report["recommended_defaults"] is True
    assert report["recommended"] == RECOMMENDED
    assert report["resolved_agents"]["concepts"]["model"] == "gpt-6-luna"
    saved = save_settings(
        config,
        {
            "plan_token": report["plan_token"],
            "default_provider": "codex",
            "recommended_defaults": False,
        },
    )
    assert saved["recommended_defaults"] is False
    assert "model" not in saved["resolved_agents"]["concepts"]
    assert "recommended_defaults: false" in (config.root / "config.yaml").read_text()
