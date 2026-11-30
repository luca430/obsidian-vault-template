"""Per-vault starter files and first-time setup.

Home.md and Obsidian's settings change inside every vault (the dashboard, Obsidian's
own rewrites), so they are not tracked. Pristine copies live in .vault-defaults/ and
are installed only where a file is missing; existing files are never overwritten.

Standard library only: scripts/new_project.py imports this before any virtual
environment exists.
"""

from __future__ import annotations

import json
import os
import re
import shutil
from pathlib import Path

DEFAULTS = ".vault-defaults"
# Vault path -> starter copy inside .vault-defaults/ ("obsidian", not ".obsidian",
# because ignore rules for .obsidian/ apply at every depth).
STARTER_FILES = {
    "Home.md": "Home.md",
    ".obsidian/app.json": "obsidian/app.json",
    ".obsidian/core-plugins.json": "obsidian/core-plugins.json",
    ".obsidian/graph.json": "obsidian/graph.json",
}
PLUGIN_SETTINGS = ".obsidian/plugins/research-vault/data.json"
COLLECTION_KEY = re.compile(r"^[A-Z0-9]{8}$")
LIBRARY = re.compile(r"^(?:users|groups)/\d+$")
PROVIDERS = ("codex", "claude")
# Used only if both Home.md and its starter copy are missing.
MINIMAL_HOME = """# Research vault

## Pipeline status — generated

<!-- dashboard:start -->
Last successful synchronization: never
<!-- dashboard:end -->

## Your project dashboard — user editable

Describe your project, questions and next steps here. This area is preserved.
"""


def home_template(root: Path) -> str:
    """Text the dashboard starts from when a vault has no Home.md yet."""
    path = root / DEFAULTS / STARTER_FILES["Home.md"]
    return path.read_text(encoding="utf-8") if path.is_file() else MINIMAL_HOME


def install_starter_files(root: Path) -> list[str]:
    """Copy each missing starter file into place; never overwrite an existing file."""
    created = []
    for target, source in STARTER_FILES.items():
        destination, origin = root / target, root / DEFAULTS / source
        if destination.exists() or not origin.is_file():
            continue
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(origin, destination)
        created.append(target)
    return created


def _set_scalar(text: str, key: str, value: str) -> str:
    """Replace the first `key: value` line, keeping indentation and any comment."""
    pattern = re.compile(rf"^(\s*{re.escape(key)}:\s*)[^#\n]*?(\s*(?:#.*)?)$", re.M)
    if not pattern.search(text):
        raise ValueError(f"config.example.yaml has no {key} setting")
    return pattern.sub(lambda m: m.group(1) + value + m.group(2), text, count=1)


def _set_in_section(text: str, section: str, key: str, value: str) -> str:
    """Replace `key:` inside a top-level `section:` block, keeping any comment."""
    lines = text.splitlines(keepends=True)
    start = next((i for i, line in enumerate(lines) if line.rstrip() == f"{section}:"), None)
    if start is None:
        raise ValueError(f"config.example.yaml has no {section} section")
    pattern = re.compile(rf"^(\s+{re.escape(key)}:\s*)[^#\n]*?(\s*(?:#.*)?)(\r?\n?)$")
    for index in range(start + 1, len(lines)):
        line = lines[index]
        if line.strip() and not line[0].isspace():
            break  # Next top-level section.
        match = pattern.match(line)
        if match:
            lines[index] = match.group(1) + value + match.group(2) + match.group(3)
            return "".join(lines)
    raise ValueError(f"config.example.yaml has no {section}.{key} setting")


def _yaml_string(value: str) -> str:
    # Single quotes keep Windows backslashes and spaces literal.
    return "'" + value.replace("'", "''") + "'"


def claude_executable() -> str | None:
    """Absolute path of this system's Claude Code CLI, if one is installed.

    The plugin may run Python without the login shell's PATH (for example from
    Windows Obsidian into WSL, where ~/.bashrc is not read), so a bare `claude`
    can be unfound there even though it works in a terminal. Recording the path
    found here avoids that. The native installer's default location is checked
    as well, because it is often added to PATH only by shell profiles.
    """
    windows = os.name == "nt"
    candidates = [shutil.which("claude")]
    home = Path.home() / ".local" / "bin"
    candidates.append(str(home / ("claude.exe" if windows else "claude")))
    for candidate in candidates:
        if not candidate or not Path(candidate).is_file():
            continue
        path = Path(candidate).absolute()
        if not windows and (
            path.as_posix().startswith("/mnt/") or path.suffix.lower() in {".exe", ".cmd", ".bat"}
        ):
            continue  # A Windows launcher seen from WSL; the Linux runtime rejects it.
        if os.access(path, os.X_OK) or windows:
            return str(path)
    return None


def _wsl_distribution() -> str | None:
    try:
        release = Path("/proc/sys/kernel/osrelease").read_text(encoding="utf-8").lower()
    except OSError:
        return None
    return os.environ.get("WSL_DISTRO_NAME", "") if "microsoft" in release else None


def initialize(
    root: Path,
    *,
    collection: str | None = None,
    library: str | None = None,
    provider: str | None = None,
) -> dict:
    """Prepare a freshly cloned vault. Safe to repeat: existing files are kept."""
    root = Path(root).resolve()
    if collection is not None and not COLLECTION_KEY.fullmatch(collection):
        raise ValueError("The Zotero collection key has eight uppercase letters or digits")
    if library is not None and not LIBRARY.fullmatch(library):
        raise ValueError("The Zotero library is users/0, users/<id> or groups/<id>")
    if provider is not None and provider not in PROVIDERS:
        raise ValueError("The provider is codex or claude")
    created = install_starter_files(root)
    kept = []
    claude = None
    config = root / "config.yaml"
    if config.exists():
        kept.append("config.yaml")
    else:
        text = (root / "config.example.yaml").read_text(encoding="utf-8")
        if collection:
            text = _set_scalar(text, "collection_key", collection)
        if library:
            text = _set_scalar(text, "library", library)
        if provider:
            text = _set_scalar(text, "default_provider", provider)
        claude = claude_executable()
        if claude:
            text = _set_in_section(text, "claude", "executable", _yaml_string(claude))
        config.write_text(text, encoding="utf-8", newline="\n")
        created.append("config.yaml")
    works = root / "works.yaml"
    if works.exists():
        kept.append("works.yaml")
    else:
        shutil.copyfile(root / "works.example.yaml", works)
        created.append("works.yaml")
    # Preselect how the plugin runs Python. A vault set up from WSL on the Windows
    # filesystem is opened by Windows Obsidian, which must call into WSL; any other
    # vault runs Python natively. The plugin's own settings can change this later.
    plugin = root / PLUGIN_SETTINGS
    distribution = _wsl_distribution()
    settings = {"mode": "native"}
    if distribution is not None and root.as_posix().startswith("/mnt/"):
        settings = {"mode": "wsl", "distribution": distribution}
    if plugin.exists():
        kept.append(PLUGIN_SETTINGS)
    elif plugin.parent.is_dir():
        plugin.write_text(json.dumps(settings, indent=2) + "\n", encoding="utf-8")
        created.append(PLUGIN_SETTINGS)
    configured = re.search(
        r"^\s*collection_key:\s*['\"]?([A-Z0-9]{8})['\"]?\s*(?:#.*)?$",
        config.read_text(encoding="utf-8"),
        re.M,
    )
    return {
        "created": created,
        "kept": kept,
        "plugin_mode": settings["mode"],
        "claude_executable": claude if "config.yaml" in created else None,
        "collection_configured": bool(configured),
    }
