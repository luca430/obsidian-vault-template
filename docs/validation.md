# Validation record and live integration checklist

## Verified in this workspace

Login-aware agent selector follow-up (2026-11-27): plugin settings now load an
inline editor for all seven agents. Provider login status gates selection; model
and intensity dropdowns depend on provider/model metadata. The command dialog
uses the same editor. Save rechecks changed providers, validates known model
efforts and rejects concurrent edits. Refresh retains staged choices; explicit
provider changes clear incompatible model/effort overrides. Consolidation keeps
linking's inherited settings until edited and never shares mutable retry state.

The focused Python suite passes **92 tests** across settings, checkpoints and
both runtime adapters. **57 plugin tests**, TypeScript checking, bundle generation,
Ruff checks, compilation and wheel build pass. Synthetic cases cover signed-out
providers, auth-output redaction, read-only login checks, per-model effort lists,
configured catalogs, incomplete local metadata, rejected saves, mixed providers,
inline loading, staged edits, login refresh, inheritance and unsupported saved
values. Live model inference and the desktop GUI remain untested. Login status
does not establish model entitlement: Codex metadata may be stale, and Claude
aliases expose conservative common effort levels unless an explicit catalog
supplies capabilities. No credential contents or research material enter picker
reports, and no inference or polling populates the selectors.

Resumable operations and agent profiles follow-up (2026-11-27): operations now
have atomic per-task receipts and validated outputs are saved before completion
receipts or scientific integration. Synthetic regressions cover allowance
exhaustion halfway through a collection, no additional requests to that provider,
other providers continuing, and manual/startup resumption without repeating
successful work. Shutdown between cache publication and completion, incomplete
cache repair, finite startup budgets, rate-limit cooldowns and explicit retry
limits are exercised independently of live services.

All seven scientific agent profiles support inherited global defaults and explicit
overrides. Tests cover exact model/effort catalogs, invalid profiles and token caps,
CLI-specific effort/timeout/output-limit translation, model substitution refusal,
unchanged incremental sync after settings edits, corrected failed profiles and
legacy recipe upgrades that still detect changed scientific instructions.
Claude error arrays without result text distinguish allowance exhaustion from
invalid structured output. Existing human-approval and provenance tests remain.

The plugin's dedicated settings dialog stages provider, model, effort, budgets,
timeouts and retry edits until Save; Python rejects concurrent configuration edits
and preserves unrelated YAML. Per-agent usage, persistent task counts and resume
instructions appear in diagnostics. The 50 plugin tests and TypeScript/build
checks pass. The full Python regression run passed 319 tests in 360.40 seconds,
including the synthetic 200-paper scaling case. The final focused run passes 78
checkpoint/provider tests, including two additional Claude error-envelope cases
added after that full run (321 total collected cases). Ruff lint/format,
compilation, CLI help, dependency checks and wheel build also pass.

These tests use synthetic research data and mocked provider CLIs. No real provider
request or desktop GUI was used. Account/model access and host-managed provider
policy need live verification; explicit model catalogs and typed provider failures
are validated locally. Codex's native output-token cap is rejected rather than
claimed to be enforceable; character reserves remain request estimates. The agent
audit in operations.md identifies deterministic Python work and the scientific
judgment required by every remaining LLM role. No polling, provider fallback,
approval bypass or automatic scientific-model downgrade was introduced.

Incremental synchronization and review lifecycle follow-up (2026-11-27): root causes
were whole-rendered-note graph hashes, unconditional graph selection for incomplete
documents, proposal identities tied to excerpt/natural-language payloads, and review
files without an archival lifecycle. Scientific fingerprints now exclude presentation
and graph bookkeeping; source signatures, recipes, unfinished jobs, human decisions
and canonical relationship identities have separate records. Registered endpoint IDs
are retained so a different note reusing an old path cannot inherit approval.
Successful reasoning batches are checkpointed independently of their review proposals.

The migration previews deterministic Zotero-title filenames and bibliography,
preserves user additions and aliases/comments, rewrites managed references and
registered dependency paths, and retains original review bytes/records in a private
audit history. Unmanaged reference edits require exact-note authorization and an
unchanged preview token. Finalized reviews archive transactionally with application;
restore checkpoints now allow the narrowly scoped archive paths as well.

The bundled plugin exposes dry runs (Run Options) and Interrupt. Interruption is
cooperative, records Failed and preserves completed work; Python stops its own
inference/OCR child tree without killing the WSL launcher. No provider tools,
external integration permissions, shell permissions or source-upload destinations
were expanded. An unchanged sync, including after ordinary approval/application or
rejection, performs zero inference and creates no proposals.

Validation uses synthetic PDFs/notes and mocked Zotero/LLM services. Native text
extraction and a local synthetic cancellable subprocess are exercised; live Zotero,
real Codex/Claude inference, a desktop Obsidian GUI and native Windows/WSL process
execution are not certified by these tests. Windows/WSL command construction and
plugin APIs are mocked. No real research material was added or uploaded.

Known limits: canonical identity/type and evidence-paragraph revision deduplication
are structural safeguards rather than semantic-equivalence proofs; authored notes
without explicit IDs use their stable paths as identity. Native extraction and API
reads stop at the next safe boundary/timeout. Forced OS termination cannot guarantee
a final report, but journal recovery remains available on the next mutating command.

Final validation for this follow-up:

- Full Python regression suite: **283 passed** in **253.68 seconds**.
- Plugin suite: **48 passed**; strict TypeScript checking and `npm run build` passed,
  regenerating the bundled `.obsidian/plugins/research-vault/main.js`.
- Ruff lint/format checks, Python compilation, CLI/migration help, Git whitespace
  checks, wheel build without isolation and installed-dependency checks passed.
- The 35 new lifecycle cases cover zero-inference repeated syncs after decisions,
  symmetric/inverse/alias relationship identities, immutable IDs when paths are
  reused, acknowledged/rejected revisions, partial coverage, bounded/explicit
  retries, annotation ordering/timestamps, interruption/resumption and subprocess
  cleanup, targeted updates, previewed migration of pending/applied/withheld reviews,
  transaction rollback, original history, aliases/comments, portable filenames,
  LaTeX delimiters with verbatim evidence, and read-only dry runs. Existing full
  synchronization, review refresh, both provider adapters and backup restore cases
  remain in the passing suite.

Native Obsidian plugin follow-up (2026-11-25): TypeScript build/strict type checking
passed and the bundled desktop distribution was generated under
`.obsidian/plugins/research-vault/`. The plugin suite passed **37 tests**, covering
command registration, Linux/Windows executable/venv selection, Windows-to-WSL
translation with custom mounts/distributions, spaces/Unicode/literal shell
metacharacters, invalid/missing settings and executables, bounded streaming JSON
and UTF-8 parsing, exit/error/incomplete semantics, credential redaction, duplicate
command prevention, workspace-ready opt-in startup, full-sync confirmation,
Python approval-impact preview before apply, oversized/failed preview refusal,
lock errors without retry, navigation and sidebar rendering. The existing full
Python suite passed **209 tests** in 213.37 seconds. Python Ruff lint/format and
diff whitespace checks passed. No TypeScript linter is configured.

Obsidian APIs and Windows/WSL subprocesses are mocked. This Linux run did not
launch a live Obsidian GUI, Windows Python, wsl.exe, Zotero or a real agent session.
The compiled plugin is bundled but not enabled automatically. Live desktop checks
below remain necessary. The plugin leaves the Python implementation, state schema,
agent restrictions and approval/deletion workflow unchanged.

Multiple-runtime follow-up (2026-11-25): the full synthetic suite passed **205 tests**
in 180.65 seconds, including 40 new runtime regression cases. Coverage includes
Codex and Claude Code adapters, mixed-role providers/models, run-only and detached
provider overrides, shared instructions, structured-output normalization, scientific
review warnings, approval safeguards, fabricated provenance, legacy cache keys and
envelopes, provider switches reusing extraction, historical usage metadata, metadata
integrity, optional isolated evaluation, authentication/errors/timeouts, doctor
diagnostics, native Windows npm shims and WSL executable rejection. Changed prompt
budgets also exposed a retrieval deduplication bug: fragment offsets now distinguish
repeated scientific text, and the existing full-character coverage regression passes.
Ruff lint/format, compilation, diff checks, example configuration validation, CLI
help and a wheel build without build isolation passed; the wheel includes runtimes.py.

Provider execution/authentication is mocked. Claude Code is not installed in this
workspace; no real backend inference or account/model entitlement was verified.
Native Windows/WSL CLI execution still needs live integration checks. Doctor can
verify installation/flags/login without proving model access or scientific validity.
Claude's tool restrictions are not an OS filesystem sandbox; organization-managed
executable hooks that override local settings are unsupported. Runtime/model
defaults can change externally; resolved identities/usage unavailable from a CLI
remain unknown, and legacy cache entries cannot reconstruct historical usage.

Scientific review follow-up (2026-11-25): the full synthetic suite passed **165 tests**
in 167.16 seconds, including 28 new scientific-review regression cases. These cover
unverifiable claims and links, isolation from established notes and reasoning,
consolidation warnings, cached uncertainty, Obsidian revisions, explicit approvals,
rejections, stale sources, conflicting approvals, malformed outputs and missing
provenance. A CLI regression confirms pending scientific reviews exit successfully.
Ruff lint/format checks, compilation, diff checks and wrapper CLI help also passed.
Sources and inference are synthetic/mocked; live Obsidian and Zotero execution
remain integration checks.

PDF robustness follow-up (2026-11-24): the full synthetic suite passed **137 tests**
in 427.43 seconds, including 29 PDF/OCR regression cases. Ruff lint/format checks,
compilation and wrapper CLI help also passed. Coverage includes fully scanned and
mixed native/image PDFs, blanks, sparse text, individual page extraction errors,
missing engines/language data, empty OCR output, timeouts, nonzero exits,
interrupted page-cache recovery, partial-to-complete retries, unread-page exclusion
from evidence/retrieval, manuscript coverage and diagnostics without OCR or writes.
Tesseract is not installed in this workspace; OCR engine responses and executable
resolution are mocked, while PyMuPDF extraction and rasterization use synthetic PDFs.
Actual Tesseract recognition and native Windows/WSL engine execution remain live checks.

Earlier baseline validation:

Validated on Linux under a WSL2 kernel with Python 3.12.8 using synthetic sources
and mocked services (2026-11-24):

- `.venv/bin/python -m pytest -q`: **108 passed** in 163.88 seconds.
- `ruff check src scripts tests`: passed.
- `ruff format --check src scripts tests`: passed.
- `python -m compileall -q src scripts tests`: passed.
- `python -m build --no-isolation`: wheel and source distribution built.
- `python -m pip check`: no broken requirements.
- Module, console entry point and wrapper help commands: passed.

The tests cover empty collections; adds/updates; stable parent grouping and distinct
parents with identical filenames; multiple PDFs and supplementary byte changes;
complete/paginated snapshots and failed/truncated responses; removals, flag/keep
and explicitly approved deletion; verified backup and restoration; preservation of
personal notes; approval/rejection, tampered/stale decisions and evidence-order
idempotence; unavailable/invalid agent output; manuscript PDF/LaTeX/include changes,
missing originals and revoked source authorization; unchanged projects and dry
runs avoiding inference; source evidence validation; citation records not creating
links; internal Markdown-link impacts; OS locks, interrupted transactions and
concurrent user edits. Additional regression tests cover native/WSL path modes,
UTF-8 URLs, spaces, Unicode, UNC/drive translation, managed/linked attachments,
missing/offline files, oversized individual documents with complete input coverage,
200-paper collections above the former global input limit, bounded graph context,
old/new discovery with original passage retrieval, cache reuse/invalidation,
interrupted chunks/documents/reasoning, later-document transaction rollback,
partial model failures, untrusted metadata isolation, diagnostic severity, old state
records and preserved reviews. Architectural regressions additionally cover partial
main/supplement processing and independent attachment states, stage-specific cache
isolation, persistent provisional concept provenance, old personal/manuscript
retrieval, bounded postings/candidate pools, section/math-aware input coverage,
structured claim provenance, failed consolidation retention, detached launch options,
child reports/progress, bounded startup scheduling, readable-main dry-run coverage,
non-starving startup queues and query ranking that excludes self-only identifiers.
Every service response is synthetic or mocked.

CI is configured for Linux and Windows on Python 3.11 and 3.13, but that matrix has
not been executed by this local run. Path modes are mocked cross-platform;
real WSL `wslpath` also translated a synthetic encoded Windows path to `/mnt/c/`
with spaces and Unicode. An unmounted synthetic drive produced a translation error,
as intended, rather than a missing-file claim. This does not establish real Windows
Zotero, OneDrive or Obsidian integration. Actual Codex CLI execution was not invoked
for research processing and no inference success is claimed. No real Zotero
collection, manuscript or personal research note was added to this template.

## Live checks before using a research project

1. On a desktop with Zotero, enable its local API and select a small test collection
   containing locally downloaded text PDFs. Configure a new project copy and run
   doctor. Confirm group-library access separately if using groups/<id>.
2. Verify the Zotero version returns Total-Results on item, collection and child
   listings, and a local file URL for every processed attachment. Test subcollections
   and an item present in two collections. Missing/inconsistent responses must fail
   safely rather than manufacture an empty snapshot.
3. Log into the installed Codex CLI in a terminal. Confirm doctor recognizes the
   required flags and authentication. Test one real summary and inspect source/page
   attribution, supplement coverage and the explicit figure/OCR limitation. Model
   responses may fail validation; inspect staging and retry after fixing the cause.
4. Run sync again unchanged and confirm no new Codex staging invocation. Change one
   supplement and confirm only its parent summary is regenerated. Change one included
   LaTeX source and confirm the work summary updates while user additions survive.
5. Enable the bundled Research Vault plugin, select Native/WSL in its settings,
   run Doctor/Dry Run and inspect the sidebar's stdout/stderr diagnostics. Verify the virtual-environment executable,
   Node/npm/native Codex resolution, PATH and native sandbox setup on Windows.
   For split WSL mode, use the same distribution for setup/login and Obsidian
   invocation, check mirrored loopback connectivity from WSL, and verify actual
   Windows URLs for managed, linked/ZotMoov and locally available OneDrive PDFs.
   Temporarily make a supplement unavailable: its parent must remain in membership,
   its main summary must remain usable with partial coverage, and the next sync must
   retry the supplement without repeating unchanged main inference. With no usable
   attachment at all, the previous note must survive unchanged.
6. Enable Research Vault's optional startup synchronization. Close/reopen the
   vault with Zotero open, then closed; the latter must report an error without
   removing membership. Trigger a second run concurrently and verify locking.
    Verify disabled startup performs status only, full sync requires confirmation,
    Apply Reviews shows Python's exact impact preview, cancelling applies nothing,
    and completion/error/incomplete states agree with the actual CLI exit codes.
7. Inspect a pending conceptual proposal: no graph link or concept page should
   exist yet. Approve it in Properties/source mode, run apply and confirm exactly
   one edge. Reject another and confirm unchanged evidence is not proposed again.
8. Configure the five core graph groups and exclude Reviews/instruction/template
   paths. Confirm colors and filters in your installed Obsidian version.
9. Remove a test paper from the collection. Inspect the review and apply --dry-run
   impact. Back up the vault, commit tracked changes and test explicit deletion;
   personal notes must remain byte-for-byte intact. Restore the checkpoint in this
   disposable project and reset its restored approved/delete decision before apply.
10. Restore the paper to the collection and verify its original key/note identity
    reactivates without duplication. Review scientific statements whose support
    changed; structural tests cannot establish scientific validity.

## Deliberate baseline limits

- PDF processing supplies native text and optional local Tesseract recognition.
  OCR is uncertain, and image/figure interpretation, decryption and non-PDF
  supplement parsers are not included. Unprocessed pages leave coverage partial;
  metadata-only summaries are not fabricated. OCR regressions use synthetic raster
  PDFs and a mocked engine; real Tesseract/language-data integration needs a live check.
- LaTeX support resolves literal local input/include directives and preserves math
  source. It is not a TeX engine, macro evaluator or document build system.
- Synthesis and prose revisions are advisory. Users edit scientific prose and
  resolve/merge duplicate concepts manually; apply acknowledges revision reviews.
- Concept-title collision checks are structural. Broader scientific equivalence,
  contradictory findings and unsupported claims need agent suggestions and human
  judgment. Evidence excerpts prove provenance, not the validity of an inference.
- Changed parents use bounded chunks and hierarchical consolidation; successful
  chunks are cached. All detailed chunk summaries are retained, but a generated
  summary cannot guarantee preservation of every scientific nuance. There is no
  changed-page semantic diff; modified parents are reconsidered as whole jobs.
- The persistent concept registry uses an inverted lexical index and provisional
  annotations. Candidate terms, postings and the scored pool are capped. Each call
  sees selected summaries/concepts/source excerpts. Retrieval can miss distant,
  common-term-capped or vocabulary-disjoint concepts; absence of retrieval proves
  nothing about scientific relatedness. This is not exhaustive scientific review.
- Character budgets include instructions/schema/output reserve, not exact model
  tokens. Consolidation failure is explicit; it leaves validated chunks cached.
  No runtime garbage collector is included for caches/staging.
- Relationship deduplication uses persistent endpoint identities and canonical types,
  independently of wording or excerpt selection. Rejected relationships require
  explicit reconsideration with a new verified excerpt. Advisory revision deduplication
  uses issue categories and supporting paragraphs; it is a conservative structural
  safeguard rather than an automated scientific-equivalence classifier.
- A clean Git repository plus verified local ZIP is required for deletion. Backups
  are local, ignored by Git and need an independent backup strategy. Local OS locks
  do not coordinate multiple computers or cloud-synchronized replicas.
- The wheel contains the Python implementation; create vaults from a complete
  checkout with `scripts/new_project.py` (or a source distribution plus
  `scripts/research.py init`) for vault folders, scripts, saved roles and configuration.

## Additional live execution checks

Verify the documented background commands in each actual desktop environment:
Obsidian should return immediately, status/Home should advance, and the child JSON
report should finish with the correct exit code. Launch a second run while the first
holds the lock and confirm rejection. Test WSL Obsidian launching the same Linux
interpreter/Codex installation after the launcher exits. Check actual Windows API
reachability and locally accessible managed/linked/OneDrive files with doctor;
mirrored configuration alone is not evidence of successful connectivity. These
GUI/cloud/service checks are not replaced by synthetic tests.
