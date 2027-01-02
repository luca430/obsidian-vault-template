from __future__ import annotations

import json
import os
import subprocess
from copy import deepcopy
from pathlib import Path

import pytest
import yaml
from conftest import LINKING, NO_LINKS, REPO, add_paper, approve

from research_vault.agents import PROMPT_SUFFIX, AuthenticationError, Codex
from research_vault.cli import main
from research_vault.config import ROLES, Config
from research_vault.execution import launch
from research_vault.pipeline import Pipeline
from research_vault.processing import Processor
from research_vault.runtimes import ClaudeCode, LLMRunner
from research_vault.storage import VaultError


def mock_runtimes(vault, monkeypatch, transform=None, missing=(), unauthenticated=()):
    root, _, _, scientific_agent, pipeline = vault
    calls = []
    monkeypatch.setattr(
        "research_vault.agents.shutil.which",
        lambda name: (
            None if name in missing or name not in {"codex", "claude"} else f"/synthetic/bin/{name}"
        ),
    )
    # A Claude Code installed on this computer must not stand in for a missing one.
    monkeypatch.setattr("research_vault.runtimes.claude_executable", lambda: None)

    def run(command, **kwargs):
        provider = Path(command[0]).stem
        calls.append((provider, command, kwargs))
        if "--version" in command:
            return subprocess.CompletedProcess(command, 0, provider + "-cli synthetic-1", "")
        if ClaudeCode.probe_option in command:
            # By default the parser rejects a flag that --help does not list.
            unknown = f"error: unknown option '{command[1]}'"
            return subprocess.CompletedProcess(command, 1, "", unknown)
        if "--help" in command:
            adapter = Codex if provider == "codex" else ClaudeCode
            return subprocess.CompletedProcess(command, 0, " ".join(adapter.required_flags), "")
        if command[1:3] in (["login", "status"], ["auth", "status"]):
            return subprocess.CompletedProcess(
                command, int(provider in unauthenticated), '{"loggedIn":true}', ""
            )
        if provider == "codex":
            instructions, raw = kwargs["input"].split(PROMPT_SUFFIX, 1)
            payload = json.loads(raw)
        else:
            instructions = Path(command[command.index("--system-prompt-file") + 1]).read_text()
            payload = json.loads(kwargs["input"])
        role = next(
            role for role in ROLES if (root / f"agents/{role}.md").read_text() in instructions
        )
        result = scientific_agent.run(role, payload)
        if transform:
            result = transform(provider, role, result, payload)
        if provider == "codex":
            Path(command[command.index("--output-last-message") + 1]).write_text(json.dumps(result))
            stdout = json.dumps(
                {"type": "turn.completed", "usage": {"input_tokens": 10, "output_tokens": 5}}
            )
        else:
            stdout = json.dumps(
                {
                    "type": "result",
                    "subtype": "success",
                    "is_error": False,
                    "structured_output": result,
                    "usage": {"input_tokens": 10, "output_tokens": 5},
                    "modelUsage": {
                        (
                            command[command.index("--model") + 1]
                            if "--model" in command
                            else "synthetic-model"
                        ): {"inputTokens": 10}
                    },
                    "total_cost_usd": 0.01,
                }
            )
        return subprocess.CompletedProcess(command, 0, stdout, "")

    monkeypatch.setattr("research_vault.agents.subprocess.run", run)
    runner = LLMRunner(pipeline.config)
    return runner, calls


def test_claude_runs_without_tools_discovery_hooks_mcp_or_resumable_sessions(vault, monkeypatch):
    runner, calls = mock_runtimes(vault, monkeypatch)
    adapter = runner.adapters["claude"]
    assert adapter.run("linking", LINKING) == NO_LINKS
    _, command, options = calls[-1]
    for flag in (
        "--safe-mode",
        "--restricted",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--disable-slash-commands",
    ):
        assert flag in command
    assert command[command.index("--tools") + 1] == ""
    assert command[command.index("--disallowedTools") + 1] == "mcp__*"
    assert json.loads(command[command.index("--mcp-config") + 1]) == {"mcpServers": {}}
    assert json.loads(command[command.index("--settings") + 1])["disableAllHooks"]
    assert command[command.index("--setting-sources") + 1] == ""
    assert command[command.index("--permission-mode") + 1] == "dontAsk"
    assert options["cwd"].is_relative_to(vault[0] / ".pipeline/staging")
    assert "--add-dir" not in command and "--dangerously-skip-permissions" not in command
    assert "minLength" not in command[command.index("--json-schema") + 1]
    # With no configured model, the recommended linking model and effort reach the CLI.
    assert command[command.index("--model") + 1] == "claude-sonnet-5-6"
    assert command[command.index("--effort") + 1] == "high"
    assert adapter.last_metadata["resolved_models"] == ["claude-sonnet-5-6"]
    assert adapter.last_metadata["total_cost_usd"] == 0.01


def test_background_launch_forwards_provider_override(vault, monkeypatch):
    commands = []

    def spawn(command, **kwargs):
        commands.append(command)
        return type("Child", (), {"pid": 123})()

    monkeypatch.setattr("research_vault.execution.subprocess.Popen", spawn)
    result = launch(vault[-1].config.with_provider("claude"))
    assert commands[0][-2:] == ["--provider", "claude"]
    assert result["provider_override"] == "claude"


@pytest.mark.parametrize("inherited", [None, "synthetic-path"])
def test_background_launch_uses_the_running_package(vault, monkeypatch, inherited):
    """A renamed vault has a virtual environment that points at the old folder."""
    environments = []
    if inherited:
        monkeypatch.setenv("PYTHONPATH", inherited)
    else:
        monkeypatch.delenv("PYTHONPATH", raising=False)

    def spawn(command, **kwargs):
        environments.append(kwargs["env"])
        return type("Child", (), {"pid": 123})()

    monkeypatch.setattr("research_vault.execution.subprocess.Popen", spawn)
    launch(vault[-1].config)
    expected = [str(REPO / "src"), *([inherited] if inherited else [])]
    assert environments[0]["PYTHONPATH"].split(os.pathsep) == expected
    assert environments[0]["PATH"] == os.environ["PATH"]


@pytest.mark.parametrize("fallback", [False, True])
def test_claude_normalizes_structured_object_and_json_text_fallback(vault, monkeypatch, fallback):
    runner, _ = mock_runtimes(vault, monkeypatch)
    envelope = {"result": json.dumps(NO_LINKS)} if fallback else {"structured_output": NO_LINKS}
    monkeypatch.setattr(
        "research_vault.runtimes.subprocess.run",
        lambda *a, **k: subprocess.CompletedProcess(a, 0, json.dumps(envelope), ""),
    )
    assert runner.adapters["claude"].run("linking", LINKING) == NO_LINKS


@pytest.mark.parametrize(
    "envelope",
    [
        {"is_error": True, "result": "Authentication failed"},
        {"is_error": True, "result": "Execution failed"},
        {"result": "No answer"},
        {"structured_output": {**NO_LINKS, "status": "approved"}},
        ["invalid envelope"],
    ],
)
def test_claude_errors_refusals_and_invalid_outputs_fail_closed(vault, monkeypatch, envelope):
    runner, _ = mock_runtimes(vault, monkeypatch)
    monkeypatch.setattr(
        "research_vault.runtimes.subprocess.run",
        lambda *a, **k: subprocess.CompletedProcess(a, 0, json.dumps(envelope), ""),
    )
    with pytest.raises(VaultError):
        runner.adapters["claude"].run("linking", LINKING)
    assert runner.adapters["claude"].last_metadata["validation_status"] == "failed"


@pytest.mark.parametrize("provider", ["codex", "claude"])
def test_timeout_reports_provider_and_keeps_failure_metadata(vault, monkeypatch, provider):
    runner, _ = mock_runtimes(vault, monkeypatch)

    def timeout(command, **kwargs):
        raise subprocess.TimeoutExpired(
            command, 1, output=b"Private partial output", stderr="Private diagnostic"
        )

    monkeypatch.setattr("research_vault.runtimes.subprocess.run", timeout)
    from research_vault.inference_errors import InferenceTimeout

    with pytest.raises(
        InferenceTimeout, match=r"linking request timed out after 1 seconds"
    ) as failure:
        runner.run_provider("linking", LINKING, provider)
    assert runner.last_metadata["provider"] == provider
    assert runner.last_metadata["validation_status"] == "failed"
    assert runner.last_metadata["input_chars"] > 0
    stage = vault[0] / runner.last_metadata["staging"]
    assert (stage / "partial-stdout.txt").read_bytes() == b"Private partial output"
    assert (stage / "stderr.txt").read_text(encoding="utf-8") == "Private diagnostic"
    assert "Private" not in str(failure.value)
    assert ".pipeline" not in str(failure.value)


def test_doctor_optional_missing_provider_is_not_blocking_but_required_one_is(vault, monkeypatch):
    runner, _ = mock_runtimes(vault, monkeypatch, missing={"claude"})
    pipeline = Pipeline(vault[-1].config, vault[2], runner)
    report = pipeline.doctor()
    assert not report["blocking_errors"]
    assert report["providers"]["codex"]["version"] == "codex-cli synthetic-1"
    assert report["providers"]["codex"]["authentication"] == "ok"
    assert not report["providers"]["claude"]["available"]
    pipeline.config.data["llm"] = {"agents": {"linking": "claude"}}
    assert pipeline.doctor()["blocking_errors"]


def test_provider_authentication_failure_is_explicit(vault, monkeypatch):
    runner, _ = mock_runtimes(vault, monkeypatch, unauthenticated={"claude"})
    vault[-1].config.data["llm"] = {"default_provider": "claude"}
    with pytest.raises(AuthenticationError, match="Claude Code authentication"):
        runner.authenticate(["literature"])
    assert runner.diagnostics()["claude"]["authentication"] == "failed"


def test_doctor_reports_unsafe_or_obsolete_cli_flags(vault, monkeypatch):
    runner, _ = mock_runtimes(vault, monkeypatch)
    original = subprocess.run

    def obsolete(command, **kwargs):
        if Path(command[0]).name == "claude" and "--help" in command:
            return subprocess.CompletedProcess(command, 0, "--print --tools", "")
        return original(command, **kwargs)

    monkeypatch.setattr("research_vault.runtimes.subprocess.run", obsolete)
    record = runner.diagnostics()["claude"]
    assert "--safe-mode" in record["configuration_error"]


def test_flags_hidden_from_help_are_confirmed_by_the_cli_parser(vault, monkeypatch):
    runner, _ = mock_runtimes(vault, monkeypatch)
    original = subprocess.run
    probes = []

    def hidden(command, **kwargs):
        if Path(command[0]).name == "claude" and "--help" in command:
            listed = [f for f in ClaudeCode.required_flags if f != "--system-prompt-file"]
            # 2.1.332 mentions the file form only inside another option's description.
            return subprocess.CompletedProcess(
                command, 0, " ".join(listed) + " --system-prompt[-file]", ""
            )
        if ClaudeCode.probe_option in command:
            probes.append(command)
            assert kwargs["stdin"] is subprocess.DEVNULL
            accepted = command[1] == "--system-prompt-file"
            unknown = ClaudeCode.probe_option if accepted else command[1]
            return subprocess.CompletedProcess(command, 1, "", f"error: unknown option '{unknown}'")
        return original(command, **kwargs)

    monkeypatch.setattr("research_vault.runtimes.subprocess.run", hidden)
    record = runner.diagnostics()["claude"]
    assert "configuration_error" not in record, record
    assert [p[1] for p in probes] == ["--system-prompt-file"]


@pytest.mark.parametrize(
    "provider,entry",
    [("codex", "@openai/codex/bin/codex.js"), ("claude", "@anthropic-ai/claude-code/cli.js")],
)
def test_windows_npm_shims_use_node_and_never_a_shell(
    vault, monkeypatch, tmp_path, provider, entry
):
    monkeypatch.setattr("research_vault.agents.is_wsl", lambda: False)
    target = tmp_path / "node_modules" / entry
    target.parent.mkdir(parents=True)
    target.write_text("Synthetic entry")
    adapter = Codex(vault[-1].config) if provider == "codex" else ClaudeCode(vault[-1].config)
    monkeypatch.setattr(adapter, "available", lambda: str(tmp_path / f"{provider}.cmd"))
    monkeypatch.setattr("research_vault.agents.shutil.which", lambda name: "node.exe")
    assert adapter.command_prefix() == ["node.exe", str(target)]


def test_wsl_requires_linux_claude_even_when_windows_cli_is_on_path(vault, monkeypatch):
    adapter = ClaudeCode(vault[-1].config)
    monkeypatch.setattr("research_vault.agents.is_wsl", lambda: True)
    monkeypatch.setattr(adapter, "available", lambda: "/mnt/c/npm/claude.exe")
    with pytest.raises(VaultError, match="Linux Claude Code"):
        adapter.command_prefix()


@pytest.mark.parametrize(
    "llm",
    [
        {"default_provider": "missing"},
        {"agents": {"missing-role": "claude"}},
        {"agents": {"literature": {"provider": "missing"}}},
        {"agents": {"literature": {"model": 42}}},
        {"evaluation": {"enabled": "yes"}},
        {"evaluation": {"enabled": True}},
    ],
)
def test_invalid_llm_configuration_is_rejected(vault, llm):
    root = vault[0]
    data = deepcopy(vault[-1].config.data)
    data["llm"] = llm
    (root / "config.yaml").write_text(yaml.safe_dump(data))
    with pytest.raises(VaultError):
        Config.load(root)


def test_cache_metadata_is_integrity_checked_and_reused_usage_is_historical(vault, monkeypatch):
    runner, _ = mock_runtimes(vault, monkeypatch)
    config = vault[-1].config
    first = Processor(config, runner, "test", lambda *a, **k: None)
    first.run("linking", LINKING)
    second = Processor(config, runner, "test", lambda *a, **k: None)
    second.run("linking", LINKING)
    assert second.calls == 0 and second.operations[0]["cached"]
    assert second.operations[0]["usage"] == first.operations[0]["usage"]
    path = next((vault[0] / ".pipeline/cache/links").glob("*.json"))
    cached = json.loads(path.read_text())
    cached["metadata"]["provider"] = "claude"
    path.write_text(json.dumps(cached))
    previous_calls = second.calls
    second.run("linking", LINKING)
    assert second.calls == previous_calls + 1  # Only the corrupt receipt is recomputed.


def runs(pipeline):
    """What each agent request used, as recorded for the last update."""
    return pipeline.processor.operations


@pytest.mark.parametrize("provider", ["codex", "claude"])
def test_both_runtimes_produce_reviews_and_never_write_a_note_themselves(
    vault, monkeypatch, provider
):
    root, _, z, _, old = vault
    old.config.data["llm"] = {"default_provider": provider}
    runner, calls = mock_runtimes(vault, monkeypatch)
    pipeline = Pipeline(old.config, z, runner)
    add_paper(vault, 1, "First")
    report = pipeline.sync()
    assert report["complete"]
    assert {r["provider"] for r in runs(pipeline)} == {provider}
    assert all(r["instructions"]["role"] and r["cli_version"] for r in runs(pipeline))
    assert all(r["usage"]["input_tokens"] == 10 for r in runs(pipeline))
    assert not (root / "Literature/First.md").exists()
    approve(pipeline)
    assert (root / "Literature/First.md").exists()
    assert calls and all(not options.get("shell") for _, _, options in calls)


def test_each_agent_uses_its_own_provider_and_model(vault, monkeypatch):
    _, _, z, _, old = vault
    old.config.data["codex"] = {"model": "codex-test"}
    old.config.data["claude"] = {"model": "claude-default"}
    old.config.data["llm"] = {
        "agents": {
            "linking": {"provider": "claude", "model": "claude-link-test"},
            "vocabulary": "claude",
        }
    }
    runner, calls = mock_runtimes(vault, monkeypatch)
    pipeline = Pipeline(old.config, z, runner)
    add_paper(vault, 1, "First")
    pipeline.sync()
    assert {(r["role"], r["provider"], r["model"]) for r in runs(pipeline)} == {
        ("literature", "codex", "codex-test"),
        ("linking", "claude", "claude-link-test"),
        # Without a choice of its own it follows the linking agent.
        ("organizing", "claude", "claude-link-test"),
        ("vocabulary", "claude", "claude-default"),
    }
    # Nothing is new: neither the agents nor their logins are asked again.
    before = len(calls)
    assert pipeline.sync()["complete"] and len(calls) == before


def test_changing_the_provider_never_reads_a_document_again(vault, monkeypatch):
    _, _, z, agent, old = vault
    mock_runtimes(vault, monkeypatch)
    add_paper(vault, 1, "First")
    Pipeline(old.config, z, LLMRunner(old.config)).sync()
    before = len(agent.calls)
    config = old.config.with_provider("claude")
    assert Pipeline(config, z, LLMRunner(config)).sync()["complete"]
    assert len(agent.calls) == before


def test_cli_provider_applies_to_this_run_only(vault, monkeypatch, capsys):
    root, _, z, _, _ = vault
    mock_runtimes(vault, monkeypatch)
    created = []

    def create(config, progress):
        created.append(Pipeline(config, z, progress=progress))
        return created[-1]

    monkeypatch.setattr("research_vault.cli.Pipeline", create)
    before = (root / "config.yaml").read_bytes()
    add_paper(vault, 1, "First")
    assert main(["--vault", str(root), "sync", "--provider", "claude"]) == 0
    assert json.loads(capsys.readouterr().out)["complete"]
    assert {r["provider"] for r in runs(created[0])} == {"claude"}
    assert (root / "config.yaml").read_bytes() == before


def test_a_quote_not_found_on_its_page_is_marked_for_the_reviewer(vault, monkeypatch):
    _, _, z, _, old = vault

    def uncertain(_provider, role, result, payload):
        if role == "literature":
            result["ideas"][0]["evidence"][0]["quote"] = "Approximate quotation."
        return result

    runner, _ = mock_runtimes(vault, monkeypatch, uncertain)
    add_paper(vault, 1, "First")
    pipeline = Pipeline(old.config, z, runner)
    assert pipeline.sync()["complete"]
    [review] = pipeline.reviews()["reviews"]
    assert review["ideas"][0]["unverified"]
    event = next(r for r in runs(pipeline) if r["role"] == "literature")
    assert event["validation_status"] == "review_required"


@pytest.mark.parametrize("provider", ["codex", "claude"])
def test_invented_sources_and_self_approval_are_refused(vault, monkeypatch, provider):
    _, _, z, _, old = vault
    old.config.data["llm"] = {"default_provider": provider}

    def malicious(_provider, role, result, payload):
        if role == "literature" and payload["metadata"]["title"] == "First":
            result["ideas"][0]["evidence"][0]["source"] = "ABSENT01"
        if role == "linking":
            result["status"] = "approved"
        return result

    runner, _ = mock_runtimes(vault, monkeypatch, malicious)
    add_paper(vault, 1, "First")
    add_paper(vault, 2, "Second")
    pipeline = Pipeline(old.config, z, runner)
    report = pipeline.sync()
    assert not report["complete"]
    [problem] = report["problems"]
    assert problem["label"] == "Author1 2000" and "absent" in problem["error"]
    [review] = pipeline.reviews()["reviews"]
    assert review["title"] == "Second" and review["links"] == []


@pytest.mark.parametrize("broken", [False, True])
def test_the_optional_comparison_run_never_affects_the_result(vault, monkeypatch, broken):
    root, _, z, _, old = vault
    old.config.data["llm"] = {"evaluation": {"enabled": True, "provider": "claude"}}

    def second(provider, role, result, payload):
        if provider == "claude" and role == "literature":
            return {"invalid": True} if broken else {**result, "gist": "From the comparison."}
        return result

    runner, _ = mock_runtimes(vault, monkeypatch, second)
    add_paper(vault, 1, "First")
    pipeline = Pipeline(old.config, z, runner)
    report = pipeline.sync()
    assert report["complete"] and bool(report["evaluation_failures"]) is broken
    assert list((root / ".pipeline/cache/evaluations").glob("*.json"))
    assert "comparison" not in json.dumps(pipeline.reviews())


def test_claude_installed_after_the_vault_is_found_outside_path(vault, monkeypatch):
    root = vault[0]
    monkeypatch.setattr("research_vault.agents.shutil.which", lambda name: None)
    monkeypatch.setattr("research_vault.runtimes.claude_executable", lambda: "/home/x/bin/claude")
    config = Config.load(root)
    config.data["claude"] = {"executable": "claude"}
    assert ClaudeCode(config).available() == "/home/x/bin/claude"
    # A path the user configured is never replaced, and Codex has no such location.
    config.data["claude"]["executable"] = "/opt/other/claude"
    with pytest.raises(VaultError, match="unavailable"):
        ClaudeCode(config).available()
    with pytest.raises(VaultError, match="unavailable"):
        Codex(config).available()
