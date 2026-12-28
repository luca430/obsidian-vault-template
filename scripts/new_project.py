#!/usr/bin/env python3
"""Create a new research vault (one per project) from this repository.

Run it with the Python of the system that will run the pipeline:

    Linux or WSL:    python3 scripts/new_project.py ~/Vaults/my-project
    WSL, vault on Windows (opened by Windows Obsidian):
                     python3 scripts/new_project.py 'C:\\Users\\me\\Vaults\\my-project'
    Native Windows:  py -3 scripts\\new_project.py C:\\Users\\me\\Vaults\\my-project

The vault is a Git clone of this repository. Its `origin` points at this repository's
own remote, so `git pull` inside the vault updates the tool; research files are
ignored and never pushed. Standard library only: no virtual environment is needed
to run this script.
"""

from __future__ import annotations

import argparse
import importlib.util
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
WINDOWS = os.name == "nt"


def run(command: list[str], cwd: Path | None = None) -> None:
    print("+ " + " ".join(command), flush=True)
    if subprocess.run(command, cwd=cwd).returncode:
        raise SystemExit(f"Stopped: {command[0]} failed (see its message above).")


def output(command: list[str], cwd: Path | None = None) -> str | None:
    result = subprocess.run(command, cwd=cwd, capture_output=True, text=True)
    return result.stdout.strip() if result.returncode == 0 else None


def target_path(raw: str) -> Path:
    # Inside WSL, accept a Windows path for a vault on the Windows filesystem.
    if not WINDOWS and re.match(r"^[A-Za-z]:[\\/]", raw):
        if not shutil.which("wslpath"):
            raise SystemExit(f"{raw} is a Windows path; run this script with Windows Python")
        converted = output(["wslpath", "-u", raw])
        if not converted:
            raise SystemExit(f"Cannot translate {raw} with wslpath")
        return Path(converted)
    return Path(raw).expanduser()


def load_starter(vault: Path):
    """Load the new vault's own setup code by path (it uses the standard library only)."""
    spec = importlib.util.spec_from_file_location(
        "research_vault_starter", vault / "src/research_vault/starter.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Create a new research vault (one per project) from this repository."
    )
    parser.add_argument("target", help="New vault folder; must not exist or be empty")
    parser.add_argument(
        "--source",
        help="Repository to clone (URL or path). Default: this checkout, with the new "
        "vault's origin set to this checkout's remote.",
    )
    parser.add_argument("--collection", help="Zotero collection key (8 characters)")
    parser.add_argument("--library", help="Zotero library: users/0 (default) or groups/<id>")
    parser.add_argument("--provider", choices=("codex", "claude"), help="Default LLM provider")
    parser.add_argument(
        "--skip-install",
        action="store_true",
        help="Do not create .venv or install the Python package",
    )
    args = parser.parse_args()
    if sys.version_info < (3, 11):
        raise SystemExit("Python 3.11 or newer is required")
    if not shutil.which("git"):
        raise SystemExit("Git is required on this system")
    # Debian and Ubuntu package this part of Python separately. Stop before creating
    # anything rather than leave an unfinished vault.
    if not args.skip_install and importlib.util.find_spec("ensurepip") is None:
        raise SystemExit(
            "This Python cannot create virtual environments. On Debian, Ubuntu or WSL run "
            "`sudo apt install python3-venv`, then run this command again."
        )
    target = target_path(args.target).resolve()
    if target.exists() and (not target.is_dir() or any(target.iterdir())):
        raise SystemExit(f"{target} already exists and is not an empty folder")

    upstream = None
    source = args.source
    if source is None:
        if output(["git", "rev-parse", "--show-toplevel"], REPO) is None:
            raise SystemExit(f"{REPO} is not a Git checkout; pass --source")
        if output(["git", "status", "--porcelain", "--untracked-files=no"], REPO):
            print(
                "Note: uncommitted changes in this checkout are not copied; only "
                "committed code is cloned.",
                flush=True,
            )
        source = str(REPO)
        upstream = output(["git", "remote", "get-url", "origin"], REPO)

    try:
        target.mkdir(parents=True, exist_ok=True)
    except FileExistsError:
        # Windows keeps a deleted folder's name reserved while a program still has
        # it open (for example Obsidian with that vault open). WSL then neither
        # lists it nor can create it.
        raise SystemExit(
            f"{target} cannot be created: the name is still in use by Windows, usually "
            "because the folder was deleted while a program (Obsidian, Explorer, an "
            "editor or a terminal) still had it open. Close those programs, or run "
            "`wsl --shutdown` from Windows, or restart Windows; or choose another name."
        ) from None
    run(["git", "clone", source, str(target)])
    if upstream:
        # Pull future updates from the published repository, not from this checkout.
        run(["git", "remote", "set-url", "origin", upstream], target)

    starter = load_starter(target)
    try:
        result = starter.initialize(
            target, collection=args.collection, library=args.library, provider=args.provider
        )
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc
    print("Created: " + ", ".join(result["created"]), flush=True)
    if result.get("claude_executable"):
        print(f"Claude Code CLI recorded in config.yaml: {result['claude_executable']}", flush=True)

    python = target / (".venv/Scripts/python.exe" if WINDOWS else ".venv/bin/python")
    if not args.skip_install:
        run([sys.executable, "-m", "venv", str(target / ".venv")])
        run([str(python), "-m", "pip", "install", "-e", ".[dev]"], target)

    shown = output(["wslpath", "-w", str(target)]) if result["plugin_mode"] == "wsl" else None
    research = f'"{python}" "{target / "scripts" / "research.py"}"'
    login = "codex login" if (args.provider or "codex") == "codex" else "claude auth login"
    steps = [
        f"Open {shown or target} as a vault in Obsidian. Turn off Restricted mode under "
        "Settings > Community plugins and enable Research Vault "
        f"(execution mode preset: {result['plugin_mode']}).",
        f"Sign in to your LLM CLI on this system: {login}.",
        "Choose the Zotero collection and the papers in the Research sidebar > Project Setup."
        if not result["collection_configured"]
        else "Keep Zotero running with its local API enabled.",
        f"Check the setup: More > Check setup in the Research sidebar, or {research} doctor",
    ]
    if args.skip_install:
        steps.insert(1, "Create .venv and install the package as in README's quick start.")
    print("\nNext steps:\n" + "\n".join(f"{n}. {s}" for n, s in enumerate(steps, 1)))
    if upstream:
        print(f"\nUpdate the tool later with `git pull` inside the vault (origin: {upstream}).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
