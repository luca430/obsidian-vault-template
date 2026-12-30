"""Per-vault starter files, `init`, and the new-project script."""

from __future__ import annotations

import importlib.util
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
from conftest import REPO

from research_vault.cli import main
from research_vault.config import Config
from research_vault.starter import STARTER_FILES, home_template, initialize

GIT = ["git", "-c", "user.name=Synthetic", "-c", "user.email=synthetic@example.invalid"]


def starter_vault(root: Path) -> Path:
    """The tracked files a fresh clone contains that setup needs."""
    root.mkdir(parents=True)
    for name in ("config.example.yaml", "works.example.yaml", ".gitignore"):
        shutil.copy(REPO / name, root / name)
    shutil.copytree(REPO / ".vault-defaults", root / ".vault-defaults")
    plugin = root / ".obsidian/plugins/research-vault"
    plugin.mkdir(parents=True)
    shutil.copy(REPO / ".obsidian/plugins/research-vault/manifest.json", plugin)
    return root


def test_starter_files_are_shipped_and_not_tracked_in_place():
    for target, source in STARTER_FILES.items():
        assert (REPO / ".vault-defaults" / source).is_file()
    ignored = subprocess.run(
        ["git", "check-ignore", *STARTER_FILES], cwd=REPO, capture_output=True, text=True
    )
    if ignored.returncode == 128:
        pytest.skip("not a Git checkout")
    assert set(ignored.stdout.split()) == set(STARTER_FILES)


def test_dashboard_starts_from_the_starter_home_when_missing(vault):
    root, _, _, _, pipeline = vault
    (root / "Home.md").unlink()
    shutil.copytree(REPO / ".vault-defaults", root / ".vault-defaults")
    pipeline.sync()
    home = (root / "Home.md").read_text(encoding="utf-8")
    assert "- Papers: 0" in home and "## How to work" in home
    (root / "Home.md").unlink()
    shutil.rmtree(root / ".vault-defaults")
    assert "<!-- dashboard:start -->" in home_template(root)
    pipeline.sync()
    assert "- Papers: 0" in (root / "Home.md").read_text(encoding="utf-8")


def test_init_installs_missing_files_and_never_overwrites(tmp_path):
    root = starter_vault(tmp_path / "vault")
    result = initialize(root, collection="ABCD1234", library="groups/42", provider="claude")
    assert set(result["created"]) == {
        *STARTER_FILES,
        "config.yaml",
        "works.yaml",
        ".obsidian/plugins/research-vault/data.json",
    }
    assert result["collection_configured"] and result["plugin_mode"] == "native"
    config = Config.load(root)
    assert config.zotero["collection_key"] == "ABCD1234"
    assert config.zotero["library"] == "groups/42"
    assert config.runtime("linking")[0] == "claude"
    plugin = json.loads((root / ".obsidian/plugins/research-vault/data.json").read_text())
    assert plugin == {"mode": "native"}
    (root / "Home.md").write_text("My own dashboard notes", encoding="utf-8")
    again = initialize(root, collection="ZZZZ9999")
    assert again["created"] == []
    assert (root / "Home.md").read_text(encoding="utf-8") == "My own dashboard notes"
    assert Config.load(root).zotero["collection_key"] == "ABCD1234"
    for bad in ({"collection": "short"}, {"library": "nobody"}, {"provider": "other"}):
        with pytest.raises(ValueError):
            initialize(root, **bad)


def test_init_without_a_collection_leaves_setup_to_the_plugin(tmp_path, capsys):
    root = starter_vault(tmp_path / "vault")
    assert main(["--vault", str(root), "init"]) == 0
    assert json.loads(capsys.readouterr().out)["collection_configured"] is False
    assert main(["--vault", str(root), "status"]) == 0
    assert json.loads(capsys.readouterr().out)["status"] == "needs_setup"


@pytest.mark.skipif(shutil.which("git") is None, reason="Git is required")
def test_new_project_clones_points_origin_upstream_and_keeps_git_clean(tmp_path):
    source = starter_vault(tmp_path / "template")
    shutil.copytree(REPO / "scripts", source / "scripts")
    shutil.copytree(REPO / "src", source / "src", ignore=shutil.ignore_patterns("__pycache__"))
    subprocess.run([*GIT, "init", "-q"], cwd=source, check=True)
    subprocess.run([*GIT, "add", "-A"], cwd=source, check=True)
    subprocess.run([*GIT, "commit", "-q", "-m", "template"], cwd=source, check=True)
    upstream = "https://example.invalid/research-vault.git"
    subprocess.run([*GIT, "remote", "add", "origin", upstream], cwd=source, check=True)
    target = tmp_path / "Vaults" / "my project"
    command = [
        sys.executable,
        str(source / "scripts/new_project.py"),
        str(target),
        "--skip-install",
        "--collection",
        "ABCD1234",
    ]
    done = subprocess.run(command, capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    assert "Next steps" in done.stdout
    remote = subprocess.run(
        ["git", "remote", "get-url", "origin"], cwd=target, capture_output=True, text=True
    )
    assert remote.stdout.strip() == upstream
    assert (target / "Home.md").exists() and (target / ".obsidian/graph.json").exists()
    assert Config.load(target).zotero["collection_key"] == "ABCD1234"
    # Paper deletions need a clean tracked tree: setup must not dirty it.
    dirty = subprocess.run(
        ["git", "status", "--porcelain", "--untracked-files=no"],
        cwd=target,
        capture_output=True,
        text=True,
    )
    assert dirty.stdout == ""
    again = subprocess.run(command, capture_output=True, text=True)
    assert again.returncode != 0 and "not an empty folder" in again.stderr


def test_init_records_the_claude_cli_found_outside_the_default_path(tmp_path, monkeypatch):
    import research_vault.starter as starter

    home = tmp_path / "home"
    cli = home / ".local/bin" / ("claude.exe" if starter.os.name == "nt" else "claude")
    cli.parent.mkdir(parents=True)
    cli.write_text("", encoding="utf-8")
    cli.chmod(0o755)
    monkeypatch.setattr(starter.Path, "home", classmethod(lambda cls: home))
    monkeypatch.setattr(starter.shutil, "which", lambda name: None)
    root = starter_vault(tmp_path / "vault with 'quotes'")
    result = initialize(root)
    assert result["claude_executable"] == str(cli.absolute())
    config = Config.load(root, allow_unconfigured=True)
    assert config.data["claude"]["executable"] == str(cli.absolute())
    assert config.data["codex"]["executable"] == "codex"
    assert config.data["ocr"]["executable"] == "tesseract"
    # An existing config.yaml is never changed, and nothing is recorded for it.
    assert initialize(root)["claude_executable"] is None


@pytest.mark.skipif(sys.platform == "win32", reason="Linux/WSL path rules")
def test_init_ignores_windows_launchers_seen_from_wsl(tmp_path, monkeypatch):
    import research_vault.starter as starter

    launcher = tmp_path / "claude.exe"
    launcher.write_text("", encoding="utf-8")
    launcher.chmod(0o755)
    monkeypatch.setattr(starter.Path, "home", classmethod(lambda cls: tmp_path / "none"))
    monkeypatch.setattr(starter.shutil, "which", lambda name: str(launcher))
    root = starter_vault(tmp_path / "vault")
    assert initialize(root)["claude_executable"] is None
    assert Config.load(root, allow_unconfigured=True).data["claude"]["executable"] == "claude"


def test_new_project_creates_nothing_when_python_lacks_venv(tmp_path, monkeypatch):
    spec = importlib.util.spec_from_file_location("new_project", REPO / "scripts/new_project.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module.importlib.util, "find_spec", lambda name: None)
    monkeypatch.setattr(sys, "argv", ["new_project.py", str(tmp_path / "vault")])
    with pytest.raises(SystemExit, match="python3-venv"):
        module.main()
    assert not (tmp_path / "vault").exists()


@pytest.mark.parametrize("script", ["research.py", "restore_backup.py"])
def test_scripts_use_the_package_beside_them_after_a_rename(tmp_path, script):
    """The environment running the tests has the package of another folder installed."""
    root = tmp_path / "Renamed vault"
    for name in ("scripts", "src"):
        shutil.copytree(REPO / name, root / name, ignore=shutil.ignore_patterns("__pycache__"))
    code = (
        "import runpy, sys; runpy.run_path(sys.argv[1]); "
        "import research_vault; print(research_vault.__file__)"
    )
    result = subprocess.run(
        [sys.executable, "-c", code, str(root / "scripts" / script)],
        capture_output=True,
        text=True,
        cwd=tmp_path,
    )
    assert result.returncode == 0, result.stderr
    assert Path(result.stdout.strip()).resolve().is_relative_to(root.resolve())
