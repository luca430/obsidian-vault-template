"""Command line used by the terminal and by the Obsidian plugin."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from .cancellation import cancellation
from .config import KEY, PROVIDERS, Config
from .execution import finish, launch, running
from .pipeline import Pipeline
from .storage import VaultError, atomic, inside, lock, now, read_json, recover

REQUEST_ID = re.compile(r"[a-f0-9]{32}")


def arguments() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Reads papers and proposes linked notes")
    parser.add_argument(
        "--vault", type=Path, default=Path.cwd(), help="Vault root (default: current directory)"
    )
    commands = parser.add_subparsers(dest="command", required=True)
    sync = commands.add_parser(
        "sync", help="Read new documents and propose notes, links and concepts for review"
    )
    sync.add_argument("--dry-run", action="store_true", help="Only list what would be read")
    sync.add_argument("--retry", action="store_true", help="Try again what failed repeatedly")
    sync.add_argument(
        "--reread",
        action="append",
        default=[],
        metavar="ID",
        help="Read this document again (zotero:KEY or work:ID); its new note is a draft",
    )
    sync.add_argument("--background", action="store_true", help="Run detached and return")
    sync.add_argument("--provider", choices=PROVIDERS, help="Use this provider for this run only")
    sync.add_argument("--control-id", help=argparse.SUPPRESS)
    sync.add_argument("--run-id", help=argparse.SUPPRESS)
    organize = commands.add_parser(
        "organize", help="Suggest fields and topics for existing notes, for review"
    )
    organize.add_argument("--control-id", help=argparse.SUPPRESS)
    review = commands.add_parser("review", help="List pending reviews, or decide some of them")
    review.add_argument("action", choices=["list", "decide"])
    review.add_argument("--request-id", help="decide: the request file in .pipeline")
    link = commands.add_parser("link", help="Write or remove a link chosen in the Research Log")
    link.add_argument("action", choices=["add", "remove"])
    link.add_argument("--request-id", help="The request file in .pipeline")
    reset = commands.add_parser(
        "reset",
        help="Start over: preview, then remove generated notes and stored results after a "
        "verified backup; your own notes, rumors, fields, topics and settings are kept",
    )
    reset.add_argument("--execute", action="store_true")
    reset.add_argument("--plan-token", help="The token printed by the preview")
    reset.add_argument(
        "--keep-cache", action="store_true", help="Keep agent answers, so they are not paid again"
    )
    settings = commands.add_parser("settings", help="Show or save settings; never asks an agent")
    settings.add_argument("action", choices=["show", "save", "project", "save-project"])
    settings.add_argument("--request-id")
    settings.add_argument(
        "--no-collections", action="store_true", help="project: do not contact Zotero"
    )
    settings.add_argument("--library", help="project: list the collections of this library")
    settings.add_argument(
        "--literature", action="store_true", help="project: list the items of the collection"
    )
    settings.add_argument(
        "--collection", help="project: with --literature, list this collection instead"
    )
    settings.add_argument("--subcollections", action="store_true", help=argparse.SUPPRESS)
    commands.add_parser("status")
    commands.add_parser("doctor", help="Check Zotero, the agents, OCR and your files")
    init = commands.add_parser(
        "init", help="Create missing files of a new vault; never overwrites an existing one"
    )
    init.add_argument("--collection", help="Zotero collection key for a new config.yaml")
    init.add_argument("--library", help="Zotero library for a new config.yaml (default users/0)")
    init.add_argument("--provider", choices=PROVIDERS, help="Provider for a new config.yaml")
    return parser


def show(value) -> None:
    print(json.dumps(value, ensure_ascii=False, indent=2))


def request_file(root: Path, kind: str, request_id: str | None) -> Path:
    """The one-time request the plugin left in the vault; larger than a command line allows."""
    if not request_id or not REQUEST_ID.fullmatch(request_id):
        raise VaultError(f"Invalid {kind} request identifier")
    return inside(root, f".pipeline/{kind}-request-{request_id}.json")


def settings_command(args, root: Path) -> dict:
    from .project_settings import inspect_project, save_project
    from .settings_service import inspect_settings, save_settings

    if args.action == "show":
        return inspect_settings(Config.load(root, allow_unconfigured=True), check_providers=True)
    if args.action == "project":
        return inspect_project(
            Config.load(root, allow_unconfigured=True),
            args.library,
            list_collections=not (args.no_collections or args.literature),
            list_literature=args.literature,
            collection=args.collection,
            subcollections=args.subcollections,
        )
    path = request_file(root, "settings", args.request_id)
    with lock(root):
        config = Config.load(root, allow_unconfigured=True)
        save = save_project if args.action == "save-project" else save_settings
        result = save(config, read_json(path))
    path.unlink(missing_ok=True)
    return result


def review_command(args, pipeline) -> dict:
    if args.action == "list":
        return pipeline.reviews()
    path = request_file(pipeline.root, "review", args.request_id)
    with lock(pipeline.root):
        recover(pipeline.root)
        result = pipeline.decide(read_json(path))
    path.unlink(missing_ok=True)
    return result


def link_command(args, pipeline) -> dict:
    path = request_file(pipeline.root, "link", args.request_id)
    with lock(pipeline.root):
        recover(pipeline.root)
        result = pipeline.link(args.action, read_json(path))
    path.unlink(missing_ok=True)
    return result


def reset_command(args, pipeline) -> dict:
    from . import reset

    with lock(pipeline.root):
        if args.execute:
            return reset.execute(pipeline, args.plan_token, args.keep_cache)
        return reset.plan(pipeline, args.keep_cache)


def stop_marker(args, pipeline) -> Path | None:
    """The file with which the plugin asks a running command to stop."""
    return inside(pipeline.root, f".pipeline/cancel/{args.control_id}") if args.control_id else None


def organize_command(args, pipeline) -> dict:
    with lock(pipeline.root):
        recover(pipeline.root)
        with cancellation(stop_marker(args, pipeline)):
            return pipeline.organize()


def sync_command(args, pipeline) -> int:
    marker = stop_marker(args, pipeline)
    if args.dry_run:
        if inside(pipeline.root, ".pipeline/transaction.json").exists():
            raise VaultError("An interrupted save must be completed first; run Update once")
        with cancellation(marker):
            show(pipeline.sync(args.retry, args.reread, dry_run=True))
        return 0
    with lock(pipeline.root):
        if args.run_id:
            running(pipeline.root, args.run_id)
        recover(pipeline.root)
        try:
            with cancellation(marker):
                result = pipeline.sync(args.retry, args.reread)
        except KeyboardInterrupt:
            pipeline.report_error("Update interrupted; finished work is kept")
            raise
        except (VaultError, OSError, ValueError) as exc:
            pipeline.report_error(str(exc))
            raise
    show(result)
    code = 0 if result["complete"] else 2
    if args.run_id:
        finish(pipeline.root, args.run_id, result, code)
    return code


def run(args) -> int:
    root = args.vault.resolve()
    if args.command == "init":
        from .starter import initialize

        try:
            show(
                initialize(
                    args.vault,
                    collection=args.collection,
                    library=args.library,
                    provider=args.provider,
                )
            )
        except ValueError as exc:
            raise VaultError(str(exc)) from exc
        return 0
    if args.command == "settings":
        show(settings_command(args, root))
        return 0
    config = Config.load(
        args.vault, allow_unconfigured=args.command in {"status", "review", "link"}
    )
    if args.command == "status" and not KEY.fullmatch(str(config.zotero.get("collection_key", ""))):
        show(
            {
                "status": "needs_setup",
                "next_step": "Open Project Setup and choose a Zotero collection.",
            }
        )
        return 0
    if args.command == "sync" and args.provider:
        config = config.with_provider(args.provider)

    def progress(event):
        print(json.dumps(event, ensure_ascii=False), file=sys.stderr, flush=True)
        if args.command == "organize" or (args.command == "sync" and not args.dry_run):
            atomic(inside(root, ".pipeline/progress.json"), json.dumps({"time": now(), **event}))

    pipeline = Pipeline(config, progress=progress)
    if args.command == "sync":
        if args.background:
            if args.dry_run or args.run_id:
                raise VaultError("Use --background without --dry-run or --run-id")
            show(launch(config, args.retry, args.reread))
            return 0
        return sync_command(args, pipeline)
    if args.command == "organize":
        show(organize_command(args, pipeline))
        return 0
    if args.command == "review":
        show(review_command(args, pipeline))
        return 0
    if args.command == "link":
        show(link_command(args, pipeline))
        return 0
    if args.command == "reset":
        show(reset_command(args, pipeline))
        return 0
    result = getattr(pipeline, args.command)()
    show(result)
    return 1 if result.get("blocking_errors") else 0


def main(argv: list[str] | None = None) -> int:
    parser = arguments()
    args = parser.parse_args(argv)
    for name in ("control_id", "run_id"):
        value = getattr(args, name, None)
        if value and not REQUEST_ID.fullmatch(value):
            parser.error(f"Invalid --{name.replace('_', '-')}")
    if getattr(args, "plan_token", None) and not re.fullmatch(r"[a-f0-9]{64}", args.plan_token):
        parser.error("Invalid preview token")
    run_id = getattr(args, "run_id", None)
    try:
        return run(args)
    except (VaultError, OSError, ValueError) as exc:
        print(f"research-vault: {exc}", file=sys.stderr)
        if run_id:
            finish(args.vault.resolve(), run_id, {"error": str(exc)}, 1)
        return 1
    except KeyboardInterrupt:
        if run_id:
            finish(
                args.vault.resolve(), run_id, {"error": "Interrupted; finished work is kept"}, 130
            )
        print("research-vault: interrupted; the next update continues", file=sys.stderr)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
