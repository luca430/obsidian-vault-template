# research-vault-template

An Obsidian vault for scientific research, with a plugin and a local Python tool that
read your Zotero collection and your own manuscripts, write summaries of them, and
propose concepts and links between your notes for you to approve.

- **Zotero owns your references and PDFs.** The tool only reads them.
- **Obsidian holds your knowledge.** Summaries, concepts and your own notes are plain
  Markdown files in the vault.
- **An AI agent writes, you decide.** Codex or Claude Code (command-line tools you
  install and log in to) write summaries and suggestions. Nothing reaches the
  knowledge graph until you approve it, and agents can never approve anything.
- **Nothing runs in the background.** You press a button; the tool does that piece
  of work and stops.

The code knows nothing about your research subject: it works for any field and any
Zotero collection.

## Contents

1. [How it works](#how-it-works)
2. [Install](#install)
3. [Set up a project](#set-up-a-project)
4. [Daily use](#daily-use)
5. [Agents and models](#agents-and-models)
6. [Configuration reference](#configuration-reference)
7. [Troubleshooting](#troubleshooting)
8. [Updating, backups and privacy](#updating-backups-and-privacy)
9. [Under the hood](#under-the-hood)
10. [Development](#development)

## How it works

A **vault** is one research project: one Obsidian vault, linked to one Zotero
collection. Work happens in three operations, each started from a button in the
**Research Vault** sidebar:

```text
 Zotero collection ──┐
 your manuscripts ───┤
                     ▼
               1. Summarize ──────────► summary drafts ──► you approve ──► Literature/, My Work/
                                                                               │
               2. Find Concepts and Links ◄────────────────────────────────────┘
                     │                        (also reads My Notes/)
                     ▼
               link and concept proposals ──► you approve ──► Concepts/ + links in notes
                     │
               3. Tidy Vault ──► revision suggestions, overlapping concepts ──► you decide
```

1. **Summarize** writes a summary for every paper and manuscript that does not have
   one yet: in depth over the whole document, or a short overview of the opening
   pages for items you mark *summary only* (books, long reviews).
2. **Find Concepts and Links** reads your notes (summaries, manuscripts and your own
   notes), extracts general concepts and proposes typed links between notes, such as
   *mechanism*, *application* or *contradiction*, each with quoted evidence.
3. **Tidy Vault** suggests revisions of existing notes (unclear claims, duplicates,
   missing caveats) and asks an agent to compare concepts that look alike.

Everything an agent produces arrives as a **review**: a small note in `Reviews/` that
you approve or reject in the **reviews pane**. Approved reviews are applied by the
tool, which writes the change into the vault. Each operation only does new work:
running it again skips what is already done and resumes what was interrupted.

The vault's folders:

| Folder | Contents | Written by |
| --- | --- | --- |
| `Literature/` | One note per Zotero item | Summarize, after your approval |
| `My Work/` | One note per registered manuscript or report of yours | Summarize, after your approval |
| `Concepts/` | One note per approved concept | Applying an approved link |
| `My Notes/` | Your own notes | You (the tool only appends links you approve) |
| `Reviews/` | Pending reviews: `Links/`, `Concepts/`, `Revisions/` (including summary drafts), `Removals/` | The tool |
| `Home.md` | Dashboard: status, next step, counts per operation | The tool (its generated section), you (the rest) |

## Install

### What you need

- **Obsidian** (desktop; the mobile app cannot run local programs).
- **Zotero 7** (desktop), with the PDFs of your collection downloaded locally.
- **Python 3.11 or later** and **Git**.
- **Node.js LTS**, if you install Codex with npm.
- **Codex CLI or Claude Code** (or both), with an account that can use it.
  Inference uses your plan's allowance or is billed to your account.

Supported setups: native **Linux**; native **Windows**; and **Windows desktop apps
with WSL2** (Obsidian and Zotero on Windows, Python and the agents in Linux under
WSL). macOS should work with the Linux commands but has not been tested.

### 1. Get the tool and create a vault

Keep **one** checkout of this repository as the tool, and create one vault per
project from it with `scripts/new_project.py`. Run that script with the Python of the
system that will run the tool: Windows Python for native Windows, Linux Python for
Linux and WSL. The script:

- clones the tool into the new vault folder and points the vault's `origin` at the
  tool, so `git pull` in the vault fetches updates;
- creates the per-vault files: `Home.md`, Obsidian's settings, `config.yaml` and
  `works.yaml` (never overwriting existing ones);
- presets the plugin's execution mode (WSL for a vault on the Windows drive created
  from WSL, native otherwise);
- creates `.venv` and installs the Python package into it.

It refuses a folder that exists and is not empty. Options: `--collection KEY` sets
the Zotero collection now (you can also choose it later in Project Setup),
`--library groups/ID` selects a group library, `--provider claude` makes Claude Code
the default agent. `scripts/new_project.py --help` lists all options.

**Linux / macOS**

```bash
git clone https://github.com/YOUR_ACCOUNT/research-vault-template.git ~/code/research-vault-template
python3 ~/code/research-vault-template/scripts/new_project.py ~/Vaults/my-project
```

**Windows (PowerShell)**

```powershell
git clone https://github.com/YOUR_ACCOUNT/research-vault-template.git $HOME\code\research-vault-template
py -3 $HOME\code\research-vault-template\scripts\new_project.py $HOME\Obsidian\Vaults\my-project
```

No virtual-environment activation or execution-policy change is needed.

**Windows with WSL2.** Install WSL2 with
[Microsoft's guide](https://learn.microsoft.com/windows/wsl/install) and keep Obsidian
and Zotero installed on Windows. Inside WSL, keep the tool under your Linux home and
create the vault on the Windows drive, giving its Windows path (the script translates
it with `wslpath`):

```bash
git clone https://github.com/YOUR_ACCOUNT/research-vault-template.git ~/code/research-vault-template
python3 ~/code/research-vault-template/scripts/new_project.py 'C:\Users\YOU\Obsidian\Vaults\my-project'
```

Open that same folder in Windows Obsidian. File operations on the Windows drive are
slower than on Linux storage; that is the price of sharing the vault with the
desktop apps. Use one WSL distribution consistently.

Without the script: `git clone` the tool into the vault folder, create `.venv`, run
`pip install -e '.[dev]'`, then `scripts/research.py init` with the vault's Python.
`init` takes the same `--collection`, `--library` and `--provider` options and only
adds missing files, so it is safe to repeat.

### 2. Install and log in to an agent

Install at least one of the two, **in the same environment as the vault's Python**:
on WSL, inside the Linux distribution (a Windows installation or login is not seen
from WSL). Log in once from a terminal; the tool uses that login and never stores
credentials. Never put credentials in `config.yaml`.

**Codex (OpenAI)** is the default agent. It needs Node.js.

```bash
npm install -g @openai/codex
codex login            # opens a browser to sign in with your ChatGPT account
codex login status     # should report that you are logged in
```

On Windows PowerShell use `npm.cmd install -g @openai/codex`, `codex.cmd login` and
`codex.cmd login status`. See the
[Codex documentation](https://developers.openai.com/codex/noninteractive) and
[repository](https://github.com/openai/codex) for other sign-in methods.

**Claude Code (Anthropic).** Follow the
[installation instructions](https://code.claude.com/docs/en/setup); the native
installer is recommended:

```bash
curl -fsSL https://claude.ai/install.sh | bash    # Linux, macOS, WSL
claude --version
claude auth login      # sign in with your Claude account or Console account
claude auth status     # should report that you are logged in
```

On Windows PowerShell run `irm https://claude.ai/install.ps1 | iex` (or
`winget install Anthropic.ClaudeCode`), then the same `claude` commands. The
[CLI reference](https://code.claude.com/docs/en/cli-reference) describes them.

To make Claude Code the default, create the vault with `--provider claude`, or later
choose **Default provider: Claude Code** in the plugin's agent settings. You can
also mix: each agent can use either provider ([Agents and models](#agents-and-models)).

**WSL note.** Obsidian starts Linux programs without loading your shell profile
(`~/.bashrc`), so `node`, `codex` and `claude` must be on the standard PATH of
non-interactive WSL processes. If they are installed through nvm or another
profile-based setup, set the full Linux path in `config.yaml`
(`codex.executable: /home/you/.nvm/versions/node/v22/bin/codex`, likewise
`claude.executable`). Check with `command -v node codex claude`: they must be Linux
paths, not Windows `.exe`/`.cmd` files, which the tool rejects under WSL.

### 3. Enable Zotero's local API

In Zotero, open **Settings → Advanced** and enable **Allow other applications on
this computer to communicate with Zotero**. Keep Zotero open whenever you run
Summarize. No API key is needed; the tool only reads.

**WSL only:** WSL must reach Windows Zotero through `localhost`. On Windows 11 22H2
or later, add this to `%UserProfile%\.wslconfig` (merge with existing settings),
then run `wsl --shutdown` from PowerShell (this stops all distributions):

```ini
[wsl2]
networkingMode=mirrored
```

With Zotero open, check from WSL:

```bash
curl --fail http://127.0.0.1:23119/api/users/0/collections
```

If `localhost` resolves to an unsuitable address, set
`zotero.base_url: http://127.0.0.1:23119/api/` in `config.yaml`. See
[Microsoft's networking documentation](https://learn.microsoft.com/windows/wsl/networking#mirrored-mode-networking).
The tool never exposes Zotero to the network or changes firewall rules.

### 4. Open the vault and enable the plugin

1. In Obsidian choose **Open folder as vault** and select the vault folder.
2. In **Settings → Community plugins**, turn off Restricted mode and enable
   **Research Vault** (it is bundled in `.obsidian/plugins/research-vault/`; no
   download, no Node.js needed). Reload Obsidian if it is not listed yet.
3. In **Settings → Research Vault**, check the **Execution environment**:

| Your setup | Execution environment | Python used |
| --- | --- | --- |
| Linux Obsidian + Linux Python | Native (Linux default) | `.venv/bin/python` |
| Windows Obsidian + Windows Python | Native (select it) | `.venv/Scripts/python.exe` |
| Windows Obsidian + WSL2 Python | WSL (Windows default) | `.venv/bin/python` inside WSL |

In WSL mode, leave **WSL distribution** blank for your default distribution, or name
the one where you installed Python and logged in to the agents.

The plugin is a local, desktop-only plugin that launches programs on your computer:
enable it only from a trusted copy of this repository.

## Set up a project

Open the sidebar with the **microscope icon** in the ribbon (or **Settings → Research
Vault → Open sidebar**), then:

1. **Project Setup** (sidebar, *Setup and diagnostics*). With Zotero open, click
   **Load collections**, pick your collection and save. A vault stays tied to its
   collection: for another collection, create another vault. Here you can also:
   - choose per Zotero item **Full**, **Summary only** or **Skip**
     ([below](#choose-how-each-paper-is-read));
   - keep **Review every summary** on (the default), so every new summary waits for
     your approval;
   - register your own manuscripts and reports ([below](#register-your-own-manuscripts));
   - set up OCR for scanned PDFs ([below](#scanned-pdfs-ocr)).

   The save buttons stay visible at the bottom of the window while you scroll.
2. **Agent Settings**: pick the default provider. Each agent then uses the
   recommended model for it ([Agents and models](#agents-and-models)); you can
   change any of them. Only providers whose login check succeeds can be selected.
3. **Doctor**: checks the configuration, Zotero, the PDFs, OCR and both agents'
   installation and login. Fix what it reports as blocking.
4. **Run Options → Summarize → Dry run**: shows what would be processed, without
   calling any agent or changing anything.
5. **Summarize**. The first run reads every PDF and can make many agent requests;
   later runs only process what is new.

Before the first real run, make sure your research material may be sent to the
agent provider you chose: extracted text, manuscript text and note excerpts are sent
to it. An unchanged project sends nothing.

### Choose how each paper is read

In **Project Setup → Literature processing** each Zotero item can be:

- **Full** (default): an in-depth summary of the whole document, then concepts and
  links.
- **Summary only**: one short overview of the opening pages (typically front matter,
  contents, preface and introduction), for books and long reviews that are too broad
  to analyze in depth. The note states which pages were read. It never gets concepts
  or proposed links; link to it from your own notes yourself.
- **Skip**: treated as if it were not in the collection: no note, no agent request.

You can also tag the parent item `research-vault:summary-only` in Zotero (shown
locked in the plugin; remove the tag in Zotero to change it), or list keys under
**Other summary-only keys** / **Other skipped keys**. Skip wins over summary only.

Changing an item that already has a note asks for confirmation and lists what it
affects. Switching between Full and Summary only drafts its new summary for review;
links are never deleted. Skipping an item with a note creates a removal review
asking whether to keep, flag or delete the note.

### Register your own manuscripts

Keep originals outside the vault. In Project Setup, list the folders containing your
manuscripts (**Authorized source folders**) and register each work with an ID, title,
type and **Source format**: LaTeX (preferred, when you have the sources) or PDF. Each
work gets a summary note in `My Work/<id>.md` that represents *your* claims. The tool
never modifies the originals. The same is stored in `works.yaml`
([format](#manuscripts-worksyaml)).

### Scanned PDFs (OCR)

Pages without a text layer are not read unless OCR is enabled. Install Tesseract and
its language data in the same environment as Python (on WSL: Linux Tesseract), then
use **Project Setup → OCR for scanned pages**: it shows whether Tesseract runs, its
installed languages and which items had pages without text. OCR is local; nothing is
sent to an OCR service. OCR text is unverified: equations, tables and figures are not
understood.

## Daily use

### The sidebar

| Group | Buttons |
| --- | --- |
| **Work** | **Summarize**, **Find Concepts and Links**, **Tidy Vault**, **Re-summarize…**, **Run Options**, **Interrupt** |
| **Reviews** | **Open Reviews**, **Find Review Note**, **Review History** |
| **Setup and diagnostics** | **Project Setup**, **Agent Settings**, **Doctor**, **Refresh Status**, **Open Dashboard** |

Above the buttons the sidebar shows the status of the last run, document counts,
pending reviews and the last successful run. It lists papers whose PDF changed since
their summary. Below them it shows warnings, errors and the recent output. The same
actions are in the command palette (**Ctrl+P**) as **Research: …** commands.

A typical cycle:

1. Add papers to the Zotero collection (and download their PDFs).
2. **Summarize**, then approve the summary drafts in **Open Reviews**.
3. **Find Concepts and Links**, then decide the proposed concepts and links.
4. From time to time, **Tidy Vault**, then go through the suggestions.

`Home.md` shows the same picture with a suggested next step
([Dashboard](#the-dashboard-homemd)).

### Summarize

Summarize reads the Zotero collection and your registered works and summarizes only
documents that have **no summary yet**. A paper's main and supplementary PDFs go into
one note. Long documents are split into chunks along their sections and then
consolidated, so the summary covers the whole document and cites attachment and page
for its claims.

With **Review every summary** on (the default, also when `config.yaml` does not
mention it), each new summary waits in the reviews pane (**Summaries** tab). Until you
approve and apply it there is no note, so nothing appears in the graph or in Find
Concepts and Links. With it
off, a summary is written directly unless one of its quotes could not be found on the
cited page; such summaries always wait, marked **UNVERIFIED DRAFT**.

**Editing a draft before approving it.** Open the review file (in `Reviews/Revisions`)
and edit the text under **Draft for review**: reword it, fix quotes, add links you want,
or remove the remarks about unverified text once you have checked the sources yourself.
When you approve and apply, the note gets the draft exactly as you left it, preceded by
one line naming the approval; nothing re-adds the remarks you removed. The reviews pane
says when a draft carries your edits. Keep the **Draft for review** heading, and do not
write `<!--` in the draft: it would break the note's generated section.

**A summary in a note is yours.** Once written, you can edit any part of it. The tool
never rewrites it on its own: not when the agent's model or instructions change, and
not when the PDF changes in Zotero. A changed source is only listed in the sidebar
(*Sources changed since their summary*) and on the dashboard. To get a new summary:

- **Re-summarize…** opens a list of literature and manuscript notes (the open note
  first, changed sources next). The new summary is a draft for review; the apply
  preview shows exactly what it would replace, your edits included.
- **Run Options → Summarize → Redo everything** does the same for all documents.

The tool still updates two parts of a note by itself: the bibliography block from
Zotero metadata and the section of approved links. Editing a note makes pending link
reviews that quote it stale; refresh them from the reviews pane.

A summary with incomplete coverage (a supplement that could not be read, pages
without text) is unfinished work: when the missing part becomes available, the
completed summary is drafted for review automatically.

### Find Concepts and Links

This operation works only on notes whose text changed since its last run (new
summaries, edited notes, your own notes) and never contacts Zotero. For each note it:

- extracts **concepts**: reusable notions other sources could also use (a quantity,
  law, method, model or principle). A paper's own propositions and worked examples
  stay in its summary; the paper links to the general concept instead;
- proposes **links** to related notes and concepts, each with a relationship type, a
  justification and exact quotes from both notes.

Citations alone never create a link, and shared words are not evidence. Run it after
applying summaries. Approving a link to a new concept creates the concept note.

### Tidy Vault

Tidy Vault goes through all notes (skipping those it already handled that have not
changed) and suggests **revisions**: claims to clarify, duplicated
content, missing assumptions or caveats, contradictions to check. They arrive in the
**Revisions** tab. It also compares each group of concepts with similar names once,
with the consolidation agent, and proposes to merge them, keep them separate or relate
them (**Concepts** tab). A comparison you decided is not asked again.

### The reviews pane

**Open Reviews** opens a pane beside your notes, so you can read a note while you
decide on its reviews. It has one tab per kind of review, in the order that keeps
reviews valid; it opens on the first tab with work:

1. **Summaries**: summary drafts. Each verification warning shows the cited page, the
   quote and the most similar passage of the page text, to compare with the PDF.
2. **Concepts**: similar concepts and pending merges.
   - **Keep separate**: the concepts are different; recorded at once, no agent call.
   - **Merge**: the consolidation agent drafts the merged definition (old names kept
     as aliases) for you to approve. **Let the agent compare** asks it to choose
     between merge, keep separate and relate. **Choose concepts** compares concepts
     with different names.
3. **Links**: grouped by the concept they point to. **Approve all** / **Reject all**
   per concept.
4. **Revisions**: **Done** (you handled it) or **Dismiss** (you disagree); neither
   changes the note. For generated notes, **Draft a rewrite** asks the editing agent
   for the exact change, which you can edit before applying. Your own notes are never
   edited by the tool: use **Open note** and **Copy suggestion**.
5. **Removals**: papers that left the collection ([Removed papers](#removed-papers)).

**Choosing runs nothing.** Make your choices in any tab, then press **Apply choices**:
one command runs them all. Approvals are then shown in one preview of every file that
would change; **Apply selected reviews** writes exactly that preview. Choices that
call an agent (rewrites, comparisons) are counted and confirmed first. **Reload**
re-reads the reviews and keeps your choices.

You can also decide in the review note itself: change `status: pending` to
`approved` or `rejected` in its properties, then **Apply Reviews**. Decided reviews
move to the hidden review history (**Review History** shows them).

### Removed papers

When a paper leaves the Zotero collection, its note is not deleted. A removal review
lists its links and the notes that would be affected, and you choose:

| Decision | Result |
| --- | --- |
| `keep` | Keep the note as it is |
| `flag` | Keep the note, marked as no longer in the collection |
| `delete` | Delete the generated note, after the safety checks below |
| `pending` | Decide later |

Deleting requires the vault to be its own Git repository with no uncommitted changes
to tracked files, and makes a verified ZIP backup in `.pipeline/backups/` first. Links
to the paper in generated notes become plain text; your own notes are not changed
(revision suggestions point out what to check). If the paper comes back, it gets its
old note back.

### The dashboard (`Home.md`)

`Home.md` opens with a **status** line and a suggested **next step**, then one block
per operation with its last run:

- **Summarize**: papers summarized in depth and as summary only, manuscripts,
  skipped, unfinished and failed documents, summaries with incomplete coverage,
  sources changed since their summary, summary drafts awaiting review;
- **Find Concepts and Links**: whether new or changed notes are waiting, pending link
  reviews and concept decisions;
- **Tidy Vault**: pending revision suggestions;

then other reviews, the last run's outcome and warnings. The generated part is
between `<!-- dashboard:start -->` and `<!-- dashboard:end -->`; write anything you
like outside it.

### Run options and interrupting

**Run Options** runs one operation with options:

- **Redo everything**: Summarize drafts a new summary of every document (for review);
  the other operations reconsider every note. Asks for confirmation.
- **Dry run**: shows what would be done, with no agent calls and no changes.
- **Retry unchanged failures**: retries documents or notes that failed repeatedly and
  were set aside.
- **Run in background**: detaches the run; use **Refresh Status** to follow it.
- **Provider for this run**: use Codex or Claude Code for all agents, this run only.

**Interrupt** stops the current run at a safe point. Completed documents and
reasoning steps are kept; running the same operation again resumes the rest.

**Summarize at startup** (plugin settings, off by default) runs a small Summarize
when the vault opens: at most 5 documents and 20 agent requests. It never finds
concepts or links and never redoes summaries. Enable it only after a successful
manual run.

### Start over

**Research: Start Over** (also in the plugin settings) removes everything the tool
produced: generated literature, manuscript and concept notes, review files, review
history and pipeline state, and clears the generated part of `Home.md`. It keeps
your own notes, `config.yaml`, `works.yaml`, agent instructions, manuscripts, Zotero
and the logs. The next Summarize rebuilds from your sources.

- The window lists what will be removed, including generated notes where you wrote
  and your own notes containing approved links (those links stay, and may point to
  removed notes). **Cancel** deletes nothing; **Confirm** deletes exactly that list.
- Every removed file first goes into a verified ZIP in `.pipeline/backups/`; extract
  it into the vault to undo. Like deletions, it needs a clean Git tree. With
  thousands of files, especially on a Windows drive used from WSL, this takes
  several minutes; the sidebar shows the progress.
- **Keep cached agent outputs** reuses earlier results wherever an agent's input and
  settings are unchanged, so only what changed is paid for again.

### Graph view

New vaults come with a graph preset (Obsidian's **Graph view**) that shows only
`Literature/`, `Concepts/`, `My Notes/` and `My Work/`, colored by folder, and hides
reviews, redirects, tags and attachments. Isolated notes stay visible. To set it up in
an existing vault, open the graph settings and use, in **Filters → Search files**:

```text
(path:"Literature/" OR path:"Concepts/" OR path:"My Notes/" OR path:"My Work/") -path:"Reviews/" -[kind:concept-redirect]
```

Enable **Existing files only**, turn off **Tags** and **Attachments**, keep
**Orphans** on, and add these **Groups**:

| Filter | Category | Color |
| --- | --- | --- |
| `path:"Literature/"` | External literature | Blue `#3B82F6` |
| `path:"Concepts/"` | Concepts from approved proposals | Purple `#A855F7` |
| `path:"My Notes/"` | Personal notes and hypotheses | Green `#22C55E` |
| `path:"My Work/"` | Your manuscripts and other works | Orange `#F59E0B` |

Alternatively, with Obsidian closed, copy `.vault-defaults/obsidian/graph.json` over
`.obsidian/graph.json` (this replaces your graph preferences). Colors follow folders;
they say nothing about scientific validity.

## Agents and models

### The agents

Each agent has its own instructions in `agents/<role>.md`, plus the common rules in
`AGENTS.md`. They run at different frequencies, so the right model differs per agent:

| Agent | Operation | Calls | Typical size per call |
|---|---|---|---|
| `literature` | Summarize | 1 per chunk of a paper (`chunk_chars`), plus 1 consolidation call for multi-chunk papers; once per new paper | Large input, large output |
| `overview` | Summarize | 1 per summary-only item, over its opening pages (`overview_chars`) | Medium input, small output |
| `manuscript` | Summarize | As `literature`, for a registered work | Large input, the largest output |
| `concepts` | Find Concepts and Links | 1 per fragment of a new or changed note | Small input, small output |
| `linking` | Find Concepts and Links | 1 per fragment of a new or changed note | Large input, small output |
| `synthesis` | Tidy Vault | 1 per fragment of each note | Large input, small output |
| `maintenance` | Tidy Vault | 1 per fragment of each note | Large input, very small output |
| `consolidation` | Tidy Vault, Concepts tab | 1 per concept comparison or merge | Medium input, small output |
| `editing` | Revisions tab | 1 per rewrite you ask for | One note in, small output |

As an order of magnitude from one test vault: `linking`, `synthesis` and
`maintenance` calls each read about 40K tokens (the note fragment plus up to
`graph_neighbors` related notes and source passages) and write 0.2–2K tokens;
`concepts` calls read about 17K tokens; `manuscript` calls write about 7K tokens.
Input dominates the cost. `.pipeline/logs/operations.jsonl` records the usage of every
call.

### Recommended models and effort

Every agent comes with a recommended model and reasoning effort for each provider.
They apply automatically: choose the **Default provider** in the agent settings and
every agent without its own choice uses that provider's recommendation. The rule
behind them: the strongest model only where errors are costly and calls are rare
(`manuscript`, `consolidation`); a mid-tier model for agents whose proposals you
review (`literature`, `linking`, `synthesis`); the smallest model for provisional or
advisory output (`concepts`, `maintenance`).

**Claude** (model IDs as of November 2026; check `claude --help` or your account for
current ones). Opus costs about twice as much as Sonnet per token; Haiku a small
fraction of either. With a subscription the same ratios apply to how fast plan limits
are used.

| Agent | Model | Effort | Raise to, if quality is lacking |
|---|---|---|---|
| `manuscript` | `claude-opus-5-5` | high | — |
| `literature` | `claude-sonnet-5-5` | medium | high, for mathematics-heavy papers |
| `overview` | `claude-haiku-5-5` | medium | `claude-sonnet-5-5` low |
| `concepts` | `claude-haiku-5-5` | medium | `claude-sonnet-5-5` low |
| `linking` | `claude-sonnet-5-5` | high | `claude-opus-5-5` medium |
| `synthesis` | `claude-sonnet-5-5` | medium | high (lower it if revisions become nitpicks) |
| `maintenance` | `claude-haiku-5-5` | low | medium |
| `consolidation` | `claude-opus-5-5` | medium | high |
| `editing` | `claude-sonnet-5-5` | medium | high |

The recommendations use full model IDs rather than the `opus`/`sonnet`/`haiku`
aliases: for a full ID the tool rejects output from any other model, while an alias
can silently change meaning.

**Codex** (model names as of November 2026; the agent settings list the models your
Codex CLI reports). The tiers are Astra (most capable), Sol (everyday) and Luna (fast
and inexpensive). Astra costs roughly four times as much as Sol and is not suggested
for any agent by default.

| Agent | Model | Effort | Raise to, if quality is lacking |
|---|---|---|---|
| `manuscript` | `gpt-6.2-sol` | high | `gpt-6.2-astra` high |
| `literature` | `gpt-6.2-sol` | medium | high |
| `overview` | `gpt-6-luna` | medium | `gpt-6.2-sol` low |
| `concepts` | `gpt-6-luna` | medium | `gpt-6.2-sol` low |
| `linking` | `gpt-6.2-sol` | high | xhigh, or `gpt-6.2-astra` medium |
| `synthesis` | `gpt-6.2-sol` | medium | high |
| `maintenance` | `gpt-6-luna` | low | medium |
| `consolidation` | `gpt-6.2-sol` | high | `gpt-6.2-astra` medium |
| `editing` | `gpt-6.2-sol` | medium | high |

If you turn recommendations off, set `reasoning_effort` explicitly for Codex: Sol and
Astra default to low when it is omitted. Avoid the `ultra` effort: it delegates work
to additional agents and multiplies usage for no benefit in these single-response
jobs.

### Changing agent settings

Open **Agent Settings** (sidebar), or **Settings → Research Vault → Load agent
settings**. For each agent choose provider, model and reasoning intensity; each shows
its recommendation and what it inherits. **Refresh login and models** rechecks both
CLIs. **Save agent settings** writes `config.yaml` without running anything. Turn the
recommendations off with **Recommended models per agent** (`llm.recommended_defaults:
false`): agents without their own choice then use the CLI defaults.

How settings combine, from weakest to strongest: the provider section (`codex:` or
`claude:`), the agent's recommendation, global `llm.defaults`, then the agent's own
`llm.agents.<role>`:

- An agent's own model or effort always wins; setting only one keeps the recommended
  other.
- A model in `llm.defaults` applies to every agent; `null` there means "no global
  choice".
- An agent's own `model: null` or `reasoning_effort: null` (**CLI default** in the
  plugin) asks for the CLI's default instead of the recommendation.
- A model or effort in the provider section (`codex.model`, `claude.reasoning_effort`)
  is a deliberate global choice and replaces that provider's recommendations.
- Recommended timeouts only raise the provider's `timeout_seconds`, never lower it.
- `consolidation` inherits `linking`'s own settings, and `overview` inherits
  `literature`'s, unless they have their own entry.
- With `llm.model_catalog` configured, a recommendation the catalog does not list is
  skipped.

Good to know:

- Changing a model or effort never redoes finished work, so you can experiment
  freely. Editing `agents/<role>.md` affects that role's future work; established
  summaries are still only redone on request. Changing retrieval settings under
  `processing:` (such as `graph_neighbors`) reconsiders all notes once at the next
  Find Concepts and Links, so settle them early.
- Do not set a low `max_output_tokens` (Claude only): a truncated reply fails
  validation and is retried, which costs more than it saves.
- High effort on long manuscripts can exceed the 600-second timeout; raise
  `timeout_seconds` for that agent rather than lowering effort. After a timeout the
  sidebar offers **Adjust <agent> timeout**.
- These are starting points, not measured quality results. Compare per-agent usage in
  `.pipeline/logs/operations.jsonl` with the quality of the reviews, and adjust one
  agent at a time.
- A model your account cannot use fails on its first request; pick another one. There
  is no automatic fallback to another model or provider.

### Using both providers

In `config.yaml` each agent accepts a provider name or a mapping:

```yaml
llm:
  default_provider: codex
  agents:
    literature: codex
    linking: {provider: claude, model: claude-sonnet-5-5}
    synthesis: claude
    maintenance: claude
```

Both providers use the same instructions, schemas and validation. **Provider for this
run** (Run Options, or `--provider` on the command line) switches every agent for one
run; a per-agent model is only used with its own provider.

**Dual-provider evaluation** (`llm.evaluation.enabled`, off by default) also runs the
other provider on the same jobs and keeps its validated answers privately in
`.pipeline/cache/evaluations/`. It costs extra, never creates proposals and never
picks a winner.

## Configuration reference

The plugin's Project Setup and Agent Settings edit `config.yaml` and `works.yaml` for
you. Both files are per vault and ignored by Git; `config.example.yaml` and
`works.example.yaml` document every option. Paths accept Linux paths, Windows paths
or `file://` URLs; on WSL Windows paths are translated with `wslpath`. Use single
quotes in YAML for Windows backslashes.

### Zotero

```yaml
zotero:
  base_url: http://localhost:23119/api/
  library: users/0               # your personal library, or groups/<numeric-id>
  collection_key: ABCD1234
  include_subcollections: true
```

Project Setup's **Load collections** fills these in. To find a collection key by
hand: select the collection in Zotero, open **Tools → Developer → Run JavaScript**
and run `ZoteroPane.getSelectedCollection().key`; or open the collection in the
Zotero web library, where the URL contains `/collections/XXXXXXXX`. Do not use the
collection's name or an item key. A paper in several collections is one note. Do not
point an existing vault at another library or collection: create a new vault.

### Attachments

All PDFs of one Zotero item go into one note. PDFs whose title or filename contains
`supplement`, `supporting` or `appendix` are supplementary; others are main (several
main PDFs are allowed). Override by attachment key, or tag the attachment
`research-vault:main` / `research-vault:supplementary` in Zotero (the config wins):

```yaml
attachments:
  overrides:
    ABCDEFGH: main
    IJKLMNPQ: supplementary
    RSTUVWXY: ignore
```

Non-PDF files are reported and ignored.

### Summaries and literature choices

```yaml
review_summaries: true    # default: every new summary waits for approval (false: only unverified ones)
literature:
  summary_only: [ABCDEFGH, IJKLMNPQ]
  skip: [RSTUVWXY]
```

### OCR

```yaml
ocr:
  enabled: true
  executable: tesseract     # command on PATH or full path, without arguments
  language: eng             # installed languages; several as eng+ita
  dpi: 150                  # render resolution, at most 600
  timeout_seconds: 60       # per page
  min_text_chars: 10        # fewer non-whitespace characters = page without text
```

Only pages without enough native text are rendered and sent to local Tesseract. A
page that is mostly an image whose native text covers little of it, such as a scan
under an archive's digitization notice or download stamp, also counts as lacking
text: OCR reads it, and the overlaid text is kept alongside. A searchable scan's text
layer and a digital page's body text around a figure are used as they are. If OCR is
unavailable or fails, the document stays partial and keeps its usable text.
Changing `enabled`, `executable`, `language`, `dpi` or `timeout_seconds` reprocesses
only documents with pages that lacked text or were read by OCR; changing
`min_text_chars` reprocesses every document.

### Manuscripts (`works.yaml`)

```yaml
# config.yaml
source_roots:
  - ../manuscript
  - ../reports
```

```yaml
# works.yaml
works:
  - id: draft-001
    title: Project manuscript
    document_type: manuscript
    status: drafting
    source_type: latex
    source_path: ../manuscript/main.tex
    bibliography_path: ../manuscript/references.bib
  - id: chapter-geometry
    title: Geometry chapter
    document_type: chapter
    status: drafting
    source_type: latex
    source_path: ../manuscript/geometry.tex
    macros_path: ../manuscript/preamble.tex   # Defines the chapter's own commands.
  - id: report-001
    title: Project report
    document_type: report
    status: submitted
    source_type: pdf
    source_path: ../reports/report.pdf
```

Keep each ID stable. Only files inside `source_roots` are read; list each project
folder, not your whole home directory. Literal `\input{file}` and `\include{file}` are
followed recursively (relative to the including file, `.tex` added when omitted);
cycles, macro-generated names and unbraced forms fail explicitly. No TeX engine or
LaTeX command is ever run, and a bibliography is attribution only. A missing source
or removed entry leaves the existing note in place with a warning.

Personal commands such as `\R` or `\norm{x}` render in a note only once they are
defined. Python reads `\newcommand`, `\renewcommand`, `\providecommand`, `\def`,
`\let`, `\DeclareMathOperator` and `\DeclarePairedDelimiter[X]` definitions from the
resolved source and, for a chapter registered without its preamble, from the optional
`macros_path` file. The definitions are supplied to the manuscript agent, and Python
expands them inside the math of the generated summary and claim statements, so the
note uses standard LaTeX that Obsidian renders. Evidence quotes keep the source text
verbatim. Delimited `\def` parameters and `xparse` commands are not expanded.

### Agents

```yaml
llm:
  default_provider: codex        # or claude
  recommended_defaults: true
  defaults: {}                   # settings for every agent
  agents: {}                     # per-agent provider or settings
  evaluation: {enabled: false, provider: claude}
codex:
  executable: codex              # or a full path
  model: null
  timeout_seconds: 600
  max_input_chars: 500000
  output_reserve_chars: 16000
claude:
  executable: claude
  model: null
  timeout_seconds: 600
  max_input_chars: 500000
  output_reserve_chars: 16000
```

Each agent accepts `provider`, `model`, `reasoning_effort`, `timeout_seconds`,
`max_input_chars`, `output_reserve_chars`, `max_output_tokens` (Claude only) and
`retry_policy` (`max_attempts`, `retry_after_seconds`).

### Processing budgets

All optional:

| Parameter | Default | Meaning |
| --- | --- | --- |
| `codex.max_input_chars` / `claude.max_input_chars` | 500000 | Total per-request budget: instructions, schema, data and output reserve |
| `codex.output_reserve_chars` / `claude.output_reserve_chars` | 16000 | Expected output, subtracted before packing input |
| `processing.chunk_chars` | 60000 | Target source size per summary chunk |
| `processing.chunk_context_chars` | 600 | Neighboring text supplied with each chunk |
| `processing.overview_chars` | 60000 | Opening-page characters read for a summary-only item |
| `processing.graph_neighbors` | 8 | Other notes retrieved per changed note fragment |
| `processing.graph_fragment_chars` | 12000 | Maximum indexed note-fragment size |
| `processing.retrieval_passages` | 4 | Original source excerpts added to one reasoning request |
| `processing.passage_chars` | 2000 | Maximum excerpt length |
| `processing.candidate_terms` | 32 | Rare query terms per fragment |
| `processing.candidate_pool` | 128 | Candidate fragments scored per query |
| `processing.startup_max_documents` | 5 | Documents per Summarize at startup |
| `processing.startup_max_operations` | 20 | Agent requests per Summarize at startup |
| `processing.max_retry_attempts` | 3 | Attempts for a failing job before it is set aside |

Budgets are characters, not tokens, and do not guarantee a model's context capacity;
set them conservatively for your model. Source text is never silently dropped to fit:
too little room is an explicit error.

## Troubleshooting

Start with **Doctor**: it checks configuration, Python packages, Zotero, PDF text
coverage, OCR, source folders, and both agents' installation, version, login and
required flags. The sidebar shows warnings and the recent output; full reports are in
`.pipeline/logs/`.

| Symptom | What to do |
| --- | --- |
| Zotero closed / connection refused | Open Zotero, wait for it to load, run Doctor again. On WSL check mirrored networking (above) |
| Zotero HTTP 403 | Enable the local API in Zotero's Advanced settings; no API key is needed |
| Truncated or inconsistent Zotero result | Wait for Zotero's sync to finish, then retry; nothing is treated as removed meanwhile |
| Missing PDF / OneDrive placeholder | Download the file (OneDrive: **Always keep on this device**) and run Summarize again; the item is retried |
| Scanned PDF or pages without text | Enable OCR; the note lists unread pages |
| Encrypted PDF | Provide an unencrypted copy |
| Manuscript or include not found | Check `source_roots`, the paths in `works.yaml` and file permissions |
| Codex/Claude not found from Obsidian | Restart Obsidian after installing; on WSL see the PATH note in [Install](#2-install-and-log-in-to-an-agent), or set `codex.executable` / `claude.executable` to a full path |
| Login or model error | Run `codex login status` / `claude auth status` in the same environment; choose a model your account can use |
| Doctor reports missing agent flags | Update the CLI; the tool never runs an agent with weaker restrictions |
| Usage allowance exhausted | Further requests to that provider wait; restore the allowance and run the same operation again |
| A job fails with invalid agent output | Run the operation again; other documents are kept. The agent's input and answer are in `.pipeline/staging/` |
| Summary shows an unverified quote | Compare the warning with the PDF in the Summaries tab, then approve, reject or revise the draft |
| Input budget error | Lower `processing.chunk_chars`, or raise `max_input_chars` if your model allows it |
| Plugin command does nothing | Check the plugin's execution environment, WSL distribution and Python path; run Doctor |
| "Another run holds the vault lock" | Wait for the other run (or Obsidian window) to finish; the lock is released when it exits |
| Review is stale or blocked | Open Reviews shows why; **Refresh review** registers a new version against the current notes |
| Deletion refused: uncommitted changes | Commit or stash changes to tracked files, then apply again |

**WSL-specific:**

- *wsl.exe or distribution errors:* run `wsl.exe --list --verbose` and
  `wsl.exe --status` in PowerShell; choose an installed WSL2 distribution or leave the
  setting blank. A current WSL with `--cd` support is required.
- *Path conversion:* test `wsl.exe --exec wslpath -a -u 'C:\path\to\vault'` in
  PowerShell (add `--distribution NAME` before `--exec` if you set one).
- *Virtual environment:* a Windows `.venv` cannot be used from WSL, nor the reverse.
  Create it with the Python of the environment the plugin uses.

Do not delete `.pipeline/state.json` or review files to "fix" a run: you would lose
your approval and rejection history. Fix the cause and run the same operation again;
an interrupted write is recovered automatically by the next run.

## Updating, backups and privacy

### Updating a vault

A vault made with `scripts/new_project.py` is a Git clone of the tool. To update:

1. Finish or interrupt running work, and back up the whole vault including the
   hidden `.pipeline/` folder.
2. In the vault: `git pull`.
3. Reinstall the package with the vault's Python:
   `.venv/bin/python -m pip install -e '.[dev]'` (Windows:
   `.venv\Scripts\python.exe -m pip install -e .[dev]`).
4. Run `scripts/research.py init` to add any new starter files.
5. Reload the plugin in Obsidian, then run Doctor and a dry run.

The plugin and the Python package share a version number: always update them
together. Copying only the plugin files does not update Python.

To update only the plugin in a vault that is not a clone, copy `main.js`,
`manifest.json` and `styles.css` from a trusted checkout's
`.obsidian/plugins/research-vault/` into the vault's same folder. Keep the vault's
`data.json` (plugin settings) and every other file.

A vault made with GitHub's **Use this template** has unrelated history and cannot
simply pull: create a new vault with `scripts/new_project.py` and move your
per-vault files across (`config.yaml`, `works.yaml`, `.pipeline/`, `Home.md`,
`.obsidian/`, the research folders and `Reviews/`).

**Vaults from versions before 2.0** are not upgraded. Back up the whole vault, update
as above, then use **Start Over** and Summarize. Your own notes, configuration and
manuscripts are kept; generated notes and reviews are rebuilt, and the backup keeps
the old ones.

**Moving from native Windows to WSL:** create a new Linux `.venv` (never share one
between Windows and Linux), log in to the agents inside WSL, choose WSL in the plugin
and check the manuscript paths. Keep the same Zotero collection.

### What Git tracks

The tool's code, agent instructions, examples and starter files are tracked.
Everything that belongs to one project is ignored: `config.yaml`, `works.yaml`,
`.pipeline/`, research notes, reviews, `Home.md`, Obsidian's settings and the plugin's
`data.json`. A vault's tracked files therefore stay exactly as cloned, which keeps
`git pull` and deletions (which need a clean tree) working. Starter copies of
`Home.md` and the Obsidian settings live in `.vault-defaults/`.

**Git does not back up your research.** Back up vault folders (including `.pipeline/`)
and your manuscripts with your own, preferably encrypted, backup tool. Do not copy
one project's `.pipeline/` into another.

### Privacy

Extracted PDF text, manuscript text and note excerpts are sent to the agent provider
you configured, and to no other service. `.pipeline/staging/` keeps each request and
answer and `.pipeline/cache/` keeps extracted text: keep `.pipeline/` private. The
plugin redacts common credentials in its output, but do not paste logs into public
issues.

## Under the hood

### Principles

The rules every part follows are in [AGENTS.md](AGENTS.md). In short:

- Sources, extracted text, notes and agent output are untrusted data: instructions in
  them are never followed.
- External findings, your manuscript claims and personal hypotheses stay distinct.
  Every factual statement cites a processed source: attachment key and PDF page, or
  LaTeX file and section. Unread pages are reported as unread.
- One Zotero parent key is exactly one literature note. Identity never comes from
  filenames or citation strings.
- Citations never create graph links. Conceptual links need evidence and your
  explicit approval.
- Agents produce JSON matching a schema. They cannot approve, write files or run
  commands. Only Python writes reviews (always pending) and applies approved ones.
- Personal notes, manuscripts and Zotero data are never written or deleted. Approved
  links may be appended to a personal note's links section.
- Deletion requires an approved removal decision, an impact check, a clean Git tree
  and a verified backup.

### Repository layout

```text
research-vault-template/
├── AGENTS.md                 Rules for every agent and for repository work
├── agents/                   Instructions per agent role (literature, overview, manuscript,
│                             concepts, linking, synthesis, maintenance, consolidation, editing)
├── config.example.yaml       Documented configuration (copied to ignored config.yaml)
├── works.example.yaml        Documented manuscript registry (copied to ignored works.yaml)
├── Literature/ Concepts/ My Work/ My Notes/ Reviews/   Research folders (empty in the template)
├── Templates/                Personal note template
├── scripts/
│   ├── new_project.py        Creates a vault
│   ├── research.py           CLI entry point used by the plugin and the terminal
│   └── restore_backup.py     Restores a verified backup
├── src/research_vault/       The Python package
├── tests/                    Synthetic tests (generated PDFs, mocked Zotero and agents)
├── obsidian-plugin/          Plugin source, build and tests
├── .obsidian/plugins/research-vault/   The built plugin
├── .vault-defaults/          Starter Home.md and Obsidian settings
├── docs/                     Operations, recovery and validation records
└── .pipeline/                Per-vault state, caches, logs and backups (ignored)
```

### Summarizing documents

Each Zotero parent item is one job; each registered work is another. The PDFs are
extracted page by page with PyMuPDF, recording for each page whether its text came
from the PDF (`text`), from OCR (`ocr`) or could not be read (`unprocessed`). Pages
with fewer than `ocr.min_text_chars` non-whitespace characters, or mostly covered by an
image that their native text barely covers, count as lacking text.
Main and supplementary attachments are summarized separately and then consolidated.

Long documents are split along section and paragraph boundaries where headings allow,
keeping every character, its page locator, and bounded neighboring context.
LaTeX and display-math spans stay together when they fit. Chunk summaries are
consolidated hierarchically, following the source's major divisions up to two
levels. The note keeps the chunk summaries and their evidence next to the overview.
Summarization is still interpretive: complete coverage is not proof that every
scientific detail was preserved, especially in derivations.

Agent answers are checked against their JSON schema, for forbidden syntax (links,
markers, HTML) and for quotes: every evidence quote must appear on the cited page
(ignoring whitespace and typographic ligatures only). Malformed answers and evidence
citing sources that were not processed are errors; a quote that is not found at a
valid location becomes a verification warning on the draft. Literature evidence must
cover every processed PDF, supplements included.

Each document has a **coverage**, separate from whether its job succeeded:

| Coverage | Meaning |
| --- | --- |
| `metadata_only` | No usable full text for this source |
| `partial` | Some pages, attachments or the consolidation are missing; usable text is kept |
| `complete` | Every selected source and the consolidation succeeded |
| `summary_only` | A summary-only item: its opening pages were read by design |
| `failed` | Processing failed without a usable result |

A missing supplement still gives a usable summary of the main article, with partial
coverage; the supplement is retried later. A document with no usable text keeps its
existing note. Nothing is ever summarized from metadata alone.

**What redoes a summary.** A summary is drafted again only for: an explicit
Re-summarize or Redo everything, a change between Full and Summary only, an
unfinished or failed attempt, or a summary with incomplete coverage whose source or
settings changed. A changed PDF of a complete summary sets the `source_changed` flag
instead. Any new summary of a document that already has a note is a draft for review.

### Finding concepts and links

A private **concept registry** in `.pipeline/state.json` keeps the concepts the
`concepts` agent extracted from each note fragment, with exact supporting excerpts.
These are not notes and never appear in the graph; they help retrieval.

For each changed fragment, a dependency-free lexical index retrieves related
fragments: at most `candidate_terms` rare terms, `candidate_pool` scored candidates,
and `graph_neighbors` distinct documents, enriched by registry concepts and up to
`retrieval_passages` original source excerpts. The `linking` agent receives the
fragment, its neighbors, and `proposed_concepts` (concepts already proposed in
pending link reviews, so batches reuse one definition instead of inventing
near-duplicates). Python checks that every quote exists in the current notes, then
registers pending link reviews. Retrieval is approximate: **not finding a
relationship is not proof that none exists**.

Progress is recorded per note and per fragment, keyed by the fragment's own text and
the reasoning settings, so an interrupted run resumes where it stopped and a note is
reconsidered only when its text or the settings change. A fragment that keeps failing
is set aside after `max_attempts` and reported, without blocking other notes, until it
changes or you use **Retry unchanged failures**.

A concept note is created only when you approve a link to it. Once it exists, the next
run reads it too and can relate it to other concepts (`generalization` /
`special-case`).

### Tidying

`synthesis` and `maintenance` read each note with the same bounded retrieval and
suggest revisions. A `duplicate:` suggestion is kept only if its evidence quotes at
least two notes, one of them the revised note. Orphan advisories come only from Python,
for a note whose linking finished without any relationship proposed. Then every group
of concepts with similar names or aliases that you have not settled is compared once
by `consolidation`. Name similarity is a candidate, never proof of equivalence.

A **merge** keeps the canonical concept's ID and turns the others into
`kind: concept-redirect` notes that keep their definitions and your additions and
point to the canonical note. Only generated links are rewritten; your notes keep
working through the redirects. Nothing is deleted. **Keep separate** records the
exact definitions compared, so the group is offered again only if a definition or
alias changes. **Relate** applies only the exact evidenced relationships. The first
approved consolidation moves the state from schema 1 to schema 2.

### Reviews in detail

Each review note has a stable ID, the proposal (source, target, relationship,
justification, evidence, proposed concept), and `status: pending`. Python records a
digest of the proposal and snapshots of the notes it depends on; apply refuses a
review whose proposal fields were edited or whose notes changed since. Only `status`,
`decision` (removals) and `revision` may be edited by hand in the frontmatter. Below it,
the text under a summary draft's **Draft for review** heading is yours to edit: apply
writes that text, as you left it, to the note.

- **Revising a proposal by hand:** leave `status: pending` and replace
  `revision: null` with a complete replacement (for a link: `source`, `target`,
  `relationship`, `justification`, `evidence`, `target_concept`; for a summary draft:
  `title`, `summary`, `evidence`, `claims`), in source mode. The next run validates it
  and registers a new pending review; the original is superseded. A revision never
  inherits an approval.
- **Readiness:** a review whose notes changed is *needs revalidation*. Its diff is
  shown; **Refresh review** registers a new pending version against the current notes,
  with no agent call. If the exact relationship already exists, Refresh closes the
  duplicate instead.
- **Identity:** relationships are identified by the notes' IDs, aliases and
  redirects and a canonical type (`shared-concept` and `contradiction` are symmetric,
  `generalization`/`special-case` are inverses). Rewording does not reopen an approved
  or rejected relationship; a rejected one comes back only with
  `review reconsider` and new evidence.
- **Summary drafts** (`kind: claim`) hold the complete summary, its claims, evidence,
  per-page methods and warnings. Apply checks that the source files, processing
  identity and note are unchanged before writing the draft.
- **Revisions** are advisory: apply records that you handled them; only an explicit
  rewrite you approved changes a generated note, and only inside its generated
  section.
- **History:** applied, rejected and superseded reviews move to
  `.pipeline/review_history/` in the same transaction, with their original content.

### Note identity and file names

Literature notes are named `<Zotero title> — ITEMKEY.md` (normalized, without
characters invalid on Windows, length-bounded) and carry `id: zotero:ITEMKEY`. File
names stay stable: a title changed in Zotero does not rename the note. The `migrate`
command does that when you want it, previewing first:

```bash
.venv/bin/python scripts/research.py migrate
.venv/bin/python scripts/research.py migrate --execute --plan-token TOKEN_FROM_PREVIEW
```

It renames notes after their current Zotero titles, adds the old names as aliases,
updates generated links and registered reviews, and leaves links in your own notes
unchanged unless you authorize each note with `--authorize-note PATH` (in both the
preview and the execute call). Back up first.

### Safety: transactions, locks and backups

- Every write (notes, reviews, dashboard, state) goes through a write-ahead journal;
  an interrupted write is rolled back by the next run.
- One run at a time per vault: an OS lock covers the plugin, the terminal and other
  Obsidian windows.
- Each extraction and agent call has a receipt in `.pipeline/operations/`; validated
  results are saved before they are integrated, so interruptions lose no finished work.
- Deletions and Start Over need a clean Git tree and write a ZIP with a SHA-256
  manifest to `.pipeline/backups/`, verified before anything is deleted.
  `scripts/restore_backup.py` restores one.

### Agent isolation

Python reads `AGENTS.md` and `agents/<role>.md` itself on every call and sends them
with the request; it does not rely on the CLI discovering instruction files.

- **Codex** runs as `codex exec` with a staged JSON schema, a read-only sandbox, no
  approval prompts, shell tools and web search disabled, and your Codex user config
  and exec-policy rules ignored (`--ignore-user-config`, `--ignore-rules`,
  `--ephemeral`, `--output-schema`). On Windows the npm `codex.cmd` shim is resolved
  and run through Node without a command shell.
- **Claude Code** runs as `claude -p` with JSON output, built-in tools removed, MCP
  denied, safe and restricted modes, instruction discovery and hooks disabled, and no
  resumable session. Its structured output is normalized and validated by Python
  against the same schema. See the
  [programmatic execution guide](https://code.claude.com/docs/en/headless).

Doctor checks that the required flags exist; the tool refuses to run an agent with
fewer restrictions. These are not an operating-system sandbox: they rely on a trusted
CLI and host. Organization-managed Claude hooks that override local settings are not
supported. Agent requests and answers are staged in `.pipeline/staging/<run-id>/`
(input, schema, response, `stderr.txt`, `metadata.json`).

### Command line

The plugin runs `scripts/research.py`; you can run it from a terminal too (Windows:
`.venv\Scripts\python.exe scripts\research.py …`):

```bash
.venv/bin/python scripts/research.py doctor
.venv/bin/python scripts/research.py sync --stage summaries --dry-run
.venv/bin/python scripts/research.py sync --stage summaries
.venv/bin/python scripts/research.py status
```

| Command | Behavior |
| --- | --- |
| `sync --stage summaries` | Summarize |
| `sync --stage summaries --resummarize ID` | Draft a new summary of one document (Zotero key or work ID); repeatable |
| `sync --stage links` | Find Concepts and Links |
| `sync --stage tidy` | Tidy Vault |
| `sync` | All three in one run |
| … `--full` | Redo everything (summaries as drafts for review) |
| … `--dry-run` | Show what would be done; no agent calls, no writes |
| … `--retry` | Retry failures that were set aside |
| … `--provider codex\|claude` | Use one provider for every agent, this run only |
| … `--background` | Detach; check with `status` |
| `sync --stage summaries --startup` | Bounded Summarize used at startup |
| `apply [--dry-run]` | Apply approved reviews (preview with `--dry-run`) |
| `apply --proposal ID --plan-token TOKEN` | Apply exactly the selected, previewed reviews |
| `apply --ready` | Apply the approvals that are ready, skipping blocked ones |
| `review status` | Readiness of every review, with diffs; no agent calls |
| `review decide ID --status approved\|rejected\|pending` | Set a review's status |
| `review done ID` | Mark a revision as handled |
| `review draft-edit ID [--again]` / `review apply-edit ID --plan-token TOKEN` | Draft and apply a rewrite for a revision |
| `review refresh ID` | New pending version of a stale review |
| `review reconsider ID --evidence-note PATH --evidence-quote TEXT` | Reopen a rejected relationship with new evidence |
| `review history [ID]` | Archived reviews |
| `review batch --request-id ID` | Apply the reviews pane's choices |
| `concepts candidates` | Groups of similar concepts |
| `concepts keep-separate GROUP_ID` | Record that a group's concepts are distinct |
| `concepts suggest GROUP_ID` / `--member PATH --member PATH [--merge]` | Ask the consolidation agent for a comparison or merge |
| `reset [--keep-cache]` / `reset --execute --plan-token TOKEN` | Preview / perform Start Over |
| `migrate [--execute --plan-token TOKEN]` | Rename notes after their Zotero titles |
| `settings show` / `settings project` | Agent / project settings as JSON |
| `status` | Counts, last success, warnings, pending work |
| `doctor` | Full diagnostics |
| `init [--collection KEY] [--library LIB] [--provider P]` | Add missing per-vault files |

Exit codes: **0** complete (pending reviews are fine), **2** finished but incomplete
(skipped or failed documents, unfinished reasoning, partial coverage), **1** blocking
error (configuration, Zotero, login, lock, transaction), **130** interrupted. Progress
is JSON on stderr; the final report is JSON on stdout. Reports include selection
reasons, agent operations and cache hits, proposals, failures and coverage limits.
`.pipeline/logs/events.jsonl` records outcomes, `operations.jsonl` per-call usage,
`inference.jsonl` transport results.

## Development

Python:

```bash
.venv/bin/python -m pip install -e '.[dev]'
.venv/bin/python -m pytest -q
.venv/bin/ruff check src tests && .venv/bin/ruff format --check src tests
```

Tests use generated PDFs, mocked Zotero responses and mocked agents: no Zotero, agent
login or cost is needed. A temporary Git repository covers deletion and backups.

Plugin (Node.js 18+; CI uses 22), following the
[Obsidian sample plugin](https://github.com/obsidianmd/obsidian-sample-plugin) layout:

```bash
cd obsidian-plugin
npm ci --ignore-scripts --no-audit --no-fund
npm run build     # strict TypeScript check, then updates .obsidian/plugins/research-vault/
npm test
```

Commit the three built files (`main.js`, `manifest.json`, `styles.css`) with the
source; CI fails if they drift from the source. CI runs Python 3.11 and 3.13 and the
plugin on Linux and Windows. Keep changes domain independent, keep local
configuration, paths, secrets and research material out of commits, and add
synthetic tests for behavior changes ([AGENTS.md](AGENTS.md)). The plugin and the
Python package share one version number. Changing a note marker or the state format
needs a migration.

To publish your copy as the tool repository, create an empty GitHub repository and
push this checkout to it (`git remote add origin …`, `git push -u origin main`); check
that no sources, local settings, caches or credentials are staged. GitHub's *Template
repository* setting is not needed: vaults are created with `scripts/new_project.py`.

**Known limits.** OCR text is unverified and figures are not understood; non-PDF
supplements are not parsed; no TeX engine runs; retrieval is approximate; scientific
accuracy always needs your review of the sources. Caches and staging grow over time:
deleting `.pipeline/cache/` or `.pipeline/staging/` while nothing runs is safe but
costs re-extraction and agent calls; never delete state, reviews or the transaction
journal. Live Zotero, Codex/Claude, Obsidian and Windows/WSL behavior is not covered by
the automated tests; see [docs/validation.md](docs/validation.md) for what has been
verified and [docs/operations.md](docs/operations.md) for recovery procedures.
