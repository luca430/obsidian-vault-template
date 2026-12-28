"""Verified ZIP backups taken before anything is deleted."""

from __future__ import annotations

import hashlib
import json
import subprocess
import uuid
import zipfile
from pathlib import Path

from .storage import VaultError, inside, now


def checkpoint(root: Path, changes: dict[str, str | None], progress=None) -> str:
    """Require a clean tracked Git tree, then make a verified backup of ALL changed files.

    Generated research is ignored by default, so a Git commit alone cannot recover it.
    A ZIP plus SHA256 manifest protects ignored notes and review/state files as well.
    Each file is read once; progress, when given, hears about every few hundred files.
    """
    try:
        repo = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"],
            cwd=root,
            text=True,
            encoding="utf-8",
            capture_output=True,
            check=True,
        )
        if Path(repo.stdout.strip()).resolve() != root.resolve():
            raise VaultError("Destructive changes require this vault to be its own Git repository")
        dirty = subprocess.run(
            ["git", "status", "--porcelain", "--untracked-files=no"],
            cwd=root,
            text=True,
            encoding="utf-8",
            capture_output=True,
            check=True,
        )
        if dirty.stdout.strip():
            raise VaultError("Commit or stash tracked changes before destructive execution")
        head = subprocess.run(
            ["git", "rev-parse", "HEAD"],
            cwd=root,
            text=True,
            encoding="utf-8",
            capture_output=True,
            check=True,
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError) as exc:
        raise VaultError("Deletion requires Git and a repository with an initial commit") from exc
    name = f".pipeline/backups/{uuid.uuid4().hex}.zip"
    path = inside(root, name)
    path.parent.mkdir(parents=True, exist_ok=True)
    manifest = {"git_head": head, "created_at": now(), "files": {}}
    total = len(changes)

    def report(stage, done):
        if progress and (done % 500 == 0 or done == total):
            progress(stage, reason=f"{done} of {total} files")

    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as archive:
        for done, item in enumerate(changes, 1):
            source = inside(root, item)
            try:
                data = source.read_bytes()
            except FileNotFoundError:
                manifest["files"][item] = None
            else:
                manifest["files"][item] = hashlib.sha256(data).hexdigest()
                archive.writestr(item, data)
            report("Backing up", done)
        archive.writestr("MANIFEST.json", json.dumps(manifest, indent=2))
    # Reading a member checks its CRC; its SHA-256 must match the file as it was read.
    try:
        with zipfile.ZipFile(path) as archive:
            if json.loads(archive.read("MANIFEST.json")) != manifest:
                raise VaultError("Recovery backup verification failed; deletion refused")
            for done, (item, expected) in enumerate(manifest["files"].items(), 1):
                if (
                    expected is not None
                    and hashlib.sha256(archive.read(item)).hexdigest() != expected
                ):
                    raise VaultError("Recovery backup hash mismatch; deletion refused")
                report("Verifying the backup", done)
    except (zipfile.BadZipFile, KeyError, ValueError) as exc:
        raise VaultError("Recovery backup verification failed; deletion refused") from exc
    return name
