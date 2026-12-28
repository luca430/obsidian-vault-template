import json
from copy import deepcopy

import pytest
from conftest import LINKING, add_paper

from research_vault.config import Config
from research_vault.inference_errors import (
    AllowanceExhausted,
    AuthenticationError,
    ContextExhausted,
    InferenceTimeout,
    InvalidModel,
    InvalidOutput,
    OperationDeferred,
    RateLimited,
    provider_error,
)
from research_vault.processing import Processor
from research_vault.settings_service import inspect_settings, save_settings
from research_vault.storage import VaultError


def processor(vault):
    return Processor(vault[-1].config, vault[3], None, lambda *a, **k: None)


def source():
    return {
        "metadata": {"title": "Synthetic"},
        "pages": [
            {"source": "PDF00001", "locator": "page 1", "text": "Synthetic scientific evidence."}
        ],
    }


def test_validated_output_survives_death_before_completion_receipt(vault, monkeypatch):
    p = processor(vault)
    original = p.tasks.update

    def interrupt(key, status, **details):
        if status == "completed":
            raise KeyboardInterrupt()
        return original(key, status, **details)

    monkeypatch.setattr(p.tasks, "update", interrupt)
    with pytest.raises(KeyboardInterrupt):
        p.read("literature", source())
    assert len(vault[3].calls) == 1
    resumed = processor(vault)
    assert all(r["status"] != "running" for r in resumed.tasks.records.values())
    resumed.read("literature", source())
    assert len(vault[3].calls) == 1
    assert all(r["status"] == "completed" for r in resumed.tasks.records.values())


def test_corrupt_partial_cached_output_recomputes_only_that_task(vault):
    p = processor(vault)
    p.read("literature", source())
    record = next(r for r in p.tasks.records.values() if r["kind"] == "inference")
    (vault[0] / record["cache_path"]).write_text("{partial")
    resumed = processor(vault)
    resumed.read("literature", source())
    assert resumed.calls == 1
    assert next(iter(resumed.tasks.records.values()))["status"] == "completed"


@pytest.mark.parametrize(
    "detail,kind",
    [
        ("insufficient_quota", AllowanceExhausted),
        ("You have hit your usage limit", AllowanceExhausted),
        ("429 rate_limit_error", RateLimited),
        ("context_length_exceeded", ContextExhausted),
        ("401 unauthorized", AuthenticationError),
        ("model_not_found", InvalidModel),
        ("output truncated max_tokens", InvalidOutput),
    ],
)
def test_provider_failures_are_distinct(detail, kind):
    assert isinstance(provider_error(detail, "codex"), kind)


def test_rate_limit_waits_for_next_eligible_sync_without_polling(vault):
    p = processor(vault)
    vault[3].callback = lambda *a: (_ for _ in ()).throw(RateLimited("temporary", retry_after=3600))
    with pytest.raises(RateLimited):
        p.read("literature", source())
    before = len(vault[3].calls)
    vault[3].callback = None
    with pytest.raises(OperationDeferred):
        processor(vault).read("literature", source())
    assert len(vault[3].calls) == before
    resumed = Processor(p.config, vault[3], p.recipe, lambda *a, **k: None, retry=True)
    resumed.read("literature", source())
    assert len(vault[3].calls) == before + 1


def test_global_defaults_override_provider_defaults_and_merge_retry_policy(vault):
    config = vault[-1].config
    config.data["codex"] = {"timeout_seconds": 600, "retry_policy": {"max_attempts": 3}}
    config.data["llm"] = {
        "defaults": {
            "timeout_seconds": 200,
            "reasoning_effort": "high",
            "retry_policy": {"retry_after_seconds": 60},
        },
        "agents": {
            "linking": {"model": "precise-model", "timeout_seconds": 100, "reasoning_effort": "low"}
        },
    }
    provider, settings = config.runtime("linking")
    assert provider == "codex"
    assert settings["timeout_seconds"] == 100 and settings["reasoning_effort"] == "low"
    assert settings["retry_policy"] == {"max_attempts": 3, "retry_after_seconds": 60}
    assert config.runtime("literature")[1]["timeout_seconds"] == 200


@pytest.mark.parametrize(
    "profile",
    [
        {"reasoning_effort": "invented"},
        {"reasoning_effort": []},
        {"timeout_seconds": 0},
        {"max_input_chars": None},
        {"retry_policy": {"max_attempts": 0}},
        {"provider": "claude", "reasoning_effort": "minimal"},
        {"provider": "codex", "max_output_tokens": 100},
        {"model": "model --unsafe"},
    ],
)
def test_invalid_agent_settings_rejected(vault, profile):
    root = vault[0]
    data = deepcopy(vault[-1].config.data)
    data["llm"] = {"agents": {"linking": profile}}
    with pytest.raises(VaultError):
        Config.load(root, data_override=data)


def test_catalog_checks_model_availability_and_effort(vault):
    data = deepcopy(vault[-1].config.data)
    data["llm"] = {
        "model_catalog": {"codex": {"known": {"reasoning_efforts": ["low", "high"]}}},
        "agents": {"linking": {"model": "missing"}},
    }
    with pytest.raises(VaultError, match="unavailable"):
        Config.load(vault[0], data_override=data)
    data["llm"]["agents"]["linking"] = {"model": "known", "reasoning_effort": "max"}
    with pytest.raises(VaultError, match="does not support"):
        Config.load(vault[0], data_override=data)


def test_settings_service_validates_and_preserves_unrelated_configuration(vault, monkeypatch):
    from test_runtimes import mock_runtimes

    mock_runtimes(vault, monkeypatch)
    root = vault[0]
    path = root / "config.yaml"
    before = path.read_text() + "\n# Keep personal config comments\n"
    path.write_text(before)
    config = Config.load(root)
    report = inspect_settings(config)
    request = {
        "plan_token": report["plan_token"],
        "defaults": {"reasoning_effort": "high"},
        "agents": {"linking": {"provider": "claude", "model": "sonnet", "reasoning_effort": "low"}},
    }
    saved = save_settings(config, request)
    assert saved["resolved_agents"]["linking"]["provider"] == "claude"
    assert "# Keep personal config comments" in path.read_text()
    with pytest.raises(VaultError, match="Configuration changed"):
        save_settings(config, request)
    current = Config.load(root)
    bad = {**request, "plan_token": saved["plan_token"], "defaults": {"timeout_seconds": -1}}
    unchanged = path.read_bytes()
    with pytest.raises(VaultError):
        save_settings(current, bad)
    assert path.read_bytes() == unchanged


def test_completed_task_retains_recorded_configuration_and_usage_on_resume(vault):
    p = processor(vault)
    p.read("literature", source())
    records = deepcopy(p.tasks.records)
    vault[-1].config.data["llm"] = {
        "agents": {"literature": {"model": "new-model", "reasoning_effort": "high"}}
    }
    resumed = processor(vault)
    resumed.read("literature", source())
    assert resumed.calls == 0 and resumed.hits == 1
    assert (
        next(iter(resumed.tasks.records.values()))["recipe"]
        == next(iter(records.values()))["recipe"]
    )


def test_other_provider_continues_after_allowance_exhaustion(vault):
    from research_vault.inference_errors import AllowanceExhausted

    root, _, _, agent, pipeline = vault
    pipeline.config.data["llm"] = {"agents": {"vocabulary": "claude"}}

    class Routed:
        def run(self, role, payload):
            if role == "linking":
                raise AllowanceExhausted("codex allowance exhausted")
            return agent.run(role, payload)

        def run_provider(self, role, payload, provider):
            return self.run(role, payload)

    p = Processor(pipeline.config, Routed(), None, lambda *a, **k: None)
    payload = {"known": [], "new": [{"name": "work", "example": "Work."}]}
    with pytest.raises(AllowanceExhausted):
        p.run("linking", payload)
    assert p.run("vocabulary", payload) == {"assignments": [{"name": "work", "concept": "work"}]}
    with pytest.raises(OperationDeferred):
        p.run("concepts", payload)
    assert [role for role, _ in agent.calls] == ["vocabulary"]


def test_provider_adapters_translate_effort_timeout_and_limits(vault, monkeypatch):
    from test_runtimes import mock_runtimes

    config = vault[-1].config
    config.data["llm"] = {
        "agents": {
            "linking": {
                "provider": "codex",
                "model": "test-specific",
                "reasoning_effort": "high",
                "timeout_seconds": 123,
            },
            "vocabulary": {
                "provider": "claude",
                "model": "claude-specific",
                "reasoning_effort": "low",
                "max_output_tokens": 2048,
                "timeout_seconds": 234,
            },
        }
    }
    runner, calls = mock_runtimes(vault, monkeypatch)
    runner.run("linking", LINKING)
    runner.run("vocabulary", {"known": [], "new": []})
    inference = [(provider, args, kwargs) for provider, args, kwargs in calls if "input" in kwargs]
    assert 'model_reasoning_effort="high"' in inference[0][1]
    assert inference[0][2]["timeout"] == 123
    args = inference[1][1]
    env = inference[1][2]["env"]
    assert args[args.index("--effort") + 1] == "low"
    assert env["CLAUDE_CODE_MAX_OUTPUT_TOKENS"] == "2048"
    assert env["CLAUDE_CODE_MAX_RETRIES"] == "0" and env["MAX_STRUCTURED_OUTPUT_RETRIES"] == "3"
    assert inference[1][2]["timeout"] == 234
    settings = json.loads(args[args.index("--settings") + 1])
    assert settings["fallbackModel"] == [] and settings["autoContinueAtUsageLimit"] is False
    assert "--fallback-model" not in args


def test_model_substitution_is_rejected_before_output_is_cached(vault, monkeypatch):
    import subprocess

    from test_runtimes import mock_runtimes

    import research_vault.runtimes as runtimes

    config = vault[-1].config
    config.data["llm"] = {"agents": {"linking": {"provider": "claude", "model": "claude-exact"}}}
    runner, _ = mock_runtimes(vault, monkeypatch)
    original = runtimes.run_process

    def substitute(*args, **kwargs):
        result = original(*args, **kwargs)
        if "input" in kwargs:
            envelope = json.loads(result.stdout)
            envelope["modelUsage"] = {"claude-other": {"inputTokens": 1}}
            return subprocess.CompletedProcess(
                result.args, result.returncode, json.dumps(envelope), result.stderr
            )
        return result

    monkeypatch.setattr(runtimes, "run_process", substitute)
    with pytest.raises(InvalidModel, match="different model"):
        Processor(config, runner, None, lambda *a, **k: None).run("linking", LINKING)
    assert not list((vault[0] / ".pipeline/cache/links").glob("*.json"))


def test_agent_retry_policy_controls_document_retries(vault):
    _, _, _, agent, pipeline = vault
    add_paper(vault, 1, "First")
    pipeline.config.data["llm"] = {"agents": {"literature": {"retry_policy": {"max_attempts": 4}}}}
    agent.fail_role = "literature"
    for _ in range(4):
        pipeline.sync()
    assert sum(role == "literature" for role, _ in agent.calls) == 4
    pipeline.sync()
    assert sum(role == "literature" for role, _ in agent.calls) == 4


def test_timeout_guidance_does_not_defer_provider_or_repeat_success(vault):
    _, _, _, agent, pipeline = vault
    add_paper(vault, 1, "First")
    add_paper(vault, 2, "Second")

    def time_out(role, payload):
        if role == "literature" and payload["metadata"]["title"] == "First":
            raise InferenceTimeout("Codex literature request timed out")

    agent.callback = time_out
    report = pipeline.sync()
    assert not report["complete"]
    assert report["stopped"] is None
    assert "timeout" in report["resume_instructions"]
    assert "allowance" not in report["resume_instructions"]
    assert [p["label"] for p in report["problems"]] == ["Author1 2000"]
    assert report["read"] == ["Author2 2000"]
    agent.callback = None
    assert pipeline.sync()["complete"]
    assert agent.roles().count("literature") == 3


def test_corrected_profile_resumes_failed_task_without_full(vault):
    _, _, _, agent, pipeline = vault
    add_paper(vault, 1, "First")
    pipeline.config.data["llm"] = {
        "agents": {"literature": {"model": "bad-model", "retry_policy": {"max_attempts": 1}}}
    }
    agent.fail_role = "literature"
    pipeline.sync()
    pipeline.sync()
    assert sum(role == "literature" for role, _ in agent.calls) == 1
    agent.fail_role = None
    pipeline.config.data["llm"]["agents"]["literature"]["model"] = "corrected-model"
    report = pipeline.sync()
    assert report["complete"]
    assert sum(role == "literature" for role, _ in agent.calls) == 2


def test_context_budget_failure_has_durable_typed_receipt_without_request(vault):
    vault[-1].config.data["codex"] = {"max_input_chars": 1000}
    p = processor(vault)
    with pytest.raises(ContextExhausted):
        p.run("literature", source())
    record = next(iter(p.tasks.records.values()))
    assert record["status"] == "failed" and record["error_type"] == "context_exhausted"
    assert p.usage_by_agent()["literature"]["requests"] == 0
    assert not vault[3].calls


def test_catalog_rejects_unsupported_output_token_cap(vault):
    data = deepcopy(vault[-1].config.data)
    data["llm"] = {
        "model_catalog": {
            "claude": {"known": {"reasoning_efforts": ["high"], "max_output_tokens": 1000}}
        },
        "agents": {"linking": {"provider": "claude", "model": "known", "max_output_tokens": 2000}},
    }
    with pytest.raises(VaultError, match="output-token cap"):
        Config.load(vault[0], data_override=data)


def test_rate_limit_cooldown_resumes_even_with_one_attempt_policy(vault):
    _, _, _, agent, pipeline = vault
    add_paper(vault, 1, "First")
    pipeline.config.data["llm"] = {"agents": {"literature": {"retry_policy": {"max_attempts": 1}}}}

    def limit(role, payload):
        if role == "literature":
            raise RateLimited("temporary rate limit", retry_after=3600)

    agent.callback = limit
    first = pipeline.sync()
    assert first["complete"] is False
    assert first["status"] == "incomplete_resumable" and first["stopped"]
    agent.callback = None
    assert pipeline.sync()["inference_operations"] == 0
    assert pipeline.sync(retry=True)["complete"]


@pytest.mark.parametrize(
    "detail,error",
    [
        ("You've hit your limit; resets tomorrow", AllowanceExhausted),
        ("error_max_structured_output_retries", InvalidOutput),
    ],
)
def test_claude_error_array_is_classified_without_result_text(vault, monkeypatch, detail, error):
    import subprocess

    from test_runtimes import mock_runtimes

    import research_vault.runtimes as runtimes

    config = vault[-1].config
    config.data["llm"] = {"agents": {"linking": "claude"}}
    runner, _ = mock_runtimes(vault, monkeypatch)
    original = runtimes.run_process

    def failure(*args, **kwargs):
        if "input" in kwargs:
            return subprocess.CompletedProcess(
                args[0],
                1,
                json.dumps(
                    {"is_error": True, "subtype": "error_during_execution", "errors": [detail]}
                ),
                "",
            )
        return original(*args, **kwargs)

    monkeypatch.setattr(runtimes, "run_process", failure)
    with pytest.raises(error):
        Processor(config, runner, None, lambda *a, **k: None).run("linking", LINKING)
