#!/usr/bin/env python3
"""Command line of this vault; install the dependencies into the local venv first."""

import sys
from pathlib import Path

# The virtual environment records the folder it was installed from, which is wrong after
# the vault is renamed or moved: use the package next to this script.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from research_vault.cli import main

if __name__ == "__main__":
    raise SystemExit(main(["--vault", str(Path(__file__).resolve().parents[1]), *sys.argv[1:]]))
