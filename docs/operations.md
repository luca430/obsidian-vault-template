# Transactions, backups and recovery

## What writes what

| Data | Written by | When |
| --- | --- | --- |
| `.pipeline/readings/`, `.pipeline/reviews/`, `.pipeline/state.json` | `sync` | After each document and each step |
| Notes in `Literature/`, `My Work/`, `Concepts/`, and `## Connections` in `My Notes/` | `review decide` | Only for what the user accepted |
| `Home.md`, between its dashboard markers | `sync`, `review decide`, `reset` | With every save |
| `Fields/`, `Topics/` | The plugin, `review decide` | When the user creates one, or approves one that an agent proposed |
| Rumors, a note's `status` property | The plugin | When the user creates a rumor or changes a status |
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

- **Fields and topics could not be suggested:** the drafts can be reviewed without. The next
  update asks again for those still waiting.

## Fields and topics

`organize` looks again at the `field` and `topics` of generated notes, without reading a
source, and leaves one review; a second request replaces an undecided one. Notes of the user
and rumors are not part of it. An unchanged vault gives the same answer from the cache.

Vaults from earlier versions may have notes in `Questions/`. They stay, but the tool no longer
reads them, nor the `investigations` property. Topics written as plain text count only once a
topic with that name exists. The map of the cards is drawn anew.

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
back and verified. Personal notes, rumors the user wrote, fields, topics, configuration,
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

Effort is passed to Codex as `-c model_reasoning_effort=...` and to Claude Code as `--effort`.
`max_output_tokens` works only for Claude (`CLAUDE_CODE_MAX_OUTPUT_TOKENS`); Codex has no such
limit, so the setting is refused there. `output_reserve_chars` is an estimate used when
planning a request, in characters, not tokens. The timeout applies to each request.

Without a catalog, the provider decides on the first request whether the account can use a
model; nothing is asked only to test it. If Claude Code answers with a different model than
the full ID that was set, the answer is refused. The CLIs' own retries are limited, and
continuing after a usage limit and fallback models are switched off: a failed request is
tried again only by a later update. See the
[Claude CLI reference](https://code.claude.com/docs/en/cli-reference), its
[environment variables](https://code.claude.com/docs/en/env-vars) and the
[Codex configuration reference](https://developers.openai.com/codex/config-reference/).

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
