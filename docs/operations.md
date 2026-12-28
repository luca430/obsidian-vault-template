# Transactions, backups and recovery

## What writes what

| Data | Written by | When |
| --- | --- | --- |
| `.pipeline/readings/`, `.pipeline/reviews/`, `.pipeline/state.json` | `sync` | After each document and each step |
| Notes in `Literature/`, `My Work/`, `Concepts/`, and `## Connections` in `My Notes/` | `review decide` | Only for what the user accepted |
| `Home.md`, between its dashboard markers | `sync`, `review decide`, `reset` | With every save |
| `Questions/`, leads, a note's `status` property | The plugin | When the user creates a lead or question, or changes a status |
| `log-state.json` in the plugin folder | The plugin | Card positions, colors, filters, what was viewed |

Every Python write goes through one write-ahead journal, so notes and state change
together or not at all. Before writing a note, Python compares it with what it read; a note
edited meanwhile stops the save, and nothing is written. One operating-system lock per
vault covers the plugin, terminals and other Obsidian windows.

## Interrupted and failed updates

A document is saved as soon as it is read, and agent answers are stored under a hash of
their input before they are used. After a crash, a stop or an error, press **Update** again:
finished work is reused without a new request.

- **One document fails** (missing PDF, invalid answer): it is listed as a problem and the
  others continue. It is tried again on later updates, up to
  `processing.max_retry_attempts`, then waits for **Retry failed work** (`sync --retry`)
  or for its source or settings to change.
- **Allowance, rate limit or login:** the update stops, keeps what it has and says what to
  do. No other model or provider is used instead.
- **A source that cannot be read any more:** the note stays, with a warning.
- **A paper no longer chosen:** its undecided draft is withdrawn; its note stays.
- **Stop:** the plugin leaves a marker in `.pipeline/cancel/`. Python stops at the next safe
  point, ends its own agent or OCR process and exits with 130.

An interrupted write leaves `.pipeline/transaction.json`. The next `sync` or
`review decide` completes the recovery before doing anything else. Never delete that file,
`state.json` or the lock by hand.

## Background updates

`sync --background` starts a detached process and returns. It takes the same lock.
`status` shows its progress and its report, also kept in `.pipeline/runs/<id>.json`. A
record that still says *running* after the computer was switched off means only that the
process could not write its end; press **Update** again.

## Start over

`reset` lists what would be removed and prints a token; `reset --execute --plan-token TOKEN`
removes exactly that list. It refuses to run when the list changed, when an interrupted
write is pending, or when tracked files have uncommitted changes. Every file is first
copied into a ZIP in `.pipeline/backups/` with a SHA-256 manifest, and the archive is read
back and verified. Personal notes, leads the user wrote, central questions, configuration,
manuscripts and Zotero are never part of the list.

### Restore a backup

Stop running commands, close Obsidian and copy the whole vault, hidden folders included.
Restoring replaces later versions of the files in the backup; look at its `MANIFEST.json`
first.

Use the included script from the project root:

```bash
.venv/bin/python scripts/restore_backup.py .pipeline/backups/BACKUP_ID.zip
```

PowerShell:

```powershell
& .\.venv\Scripts\python.exe scripts\restore_backup.py .pipeline\backups\BACKUP_ID.zip
```

The script checks paths and hashes, takes the vault lock, recovers an unfinished write and
restores through the same journal. Files that did not exist at the time are removed. It
refuses a backup of another project.

## Agent profiles

Settings combine from weakest to strongest: provider section, recommendation,
`llm.defaults`, `llm.agents.<role>`. Malformed settings and effort names that a provider
does not know fail before any request. An optional `llm.model_catalog` lists the allowed
model IDs and efforts. A run-only provider (`sync --provider`) does not carry a model over
to the other provider. The plugin stages all choices until Save; Python validates them and
refuses to save over a configuration that changed meanwhile.

Codex translates effort to `-c model_reasoning_effort=...`; Claude uses `--effort`
and `CLAUDE_CODE_MAX_OUTPUT_TOKENS`. Codex exec has no supported native output-token
cap in this adapter, so that setting is rejected for Codex; output_reserve_chars
remains an estimate for request budgeting. Character counts are not token counts.
Claude's limits are subject to provider/model caps. Timeout applies to each CLI
request, and retries happen only during eligible subsequent synchronization.
Claude CLI transport retries and structured-output loops are bounded; automatic
usage-limit continuation, watchdog retries and fallback models are disabled.
See the official [Claude CLI reference](https://code.claude.com/docs/en/cli-reference),
[environment variables](https://code.claude.com/docs/en/env-vars),
[settings reference](https://code.claude.com/docs/en/settings-reference), and
[Codex configuration reference](https://developers.openai.com/codex/config-reference/).

Malformed settings and provider-incompatible effort names fail before inference.
An optional `llm.model_catalog` maps providers to allowed exact model IDs and
`reasoning_efforts` (plus optional max_output_tokens ceiling); it is a locally
maintained capability allowlist. Known Codex effort capabilities also use its
local model metadata. Without a catalog, account access and unknown model support
are checked by actual provider responses, without speculative validation requests.
Explicit full Claude model substitutions are rejected. CLI aliases/defaults resolve
according to the provider; an unreported actual model remains unknown in receipts.
No replacement model/provider is selected after failure. Host-managed provider
policies and account entitlements cannot be certified offline.

## Records of agent requests

`.pipeline/operations/` holds one receipt per request (pending, running, completed, failed,
deferred). `.pipeline/logs/operations.jsonl` records validation, reuse and usage,
`inference.jsonl` the transport, `events.jsonl` the outcome of each command.
`.pipeline/staging/<run-id>/` keeps the input, schema and answer. Deleting staging or cache
while nothing runs is safe; the cache is then paid for again when needed.

## Notes the tool can work with

The tool recognizes its notes by the `id` property and by the markers
`<!-- managed:start -->` and `<!-- managed:end -->`. If the markers of a note are damaged, it
refuses to replace that section rather than guess. A bullet is found by its block name
(`^i1`) at the end of the line; removing it only means that later links are not added to
that line. The Research Log reads connections from `*relation* [[note]]`; any other link
counts as a mention.
