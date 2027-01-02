# Research Vault

An Obsidian vault for scientific research, with a plugin and a local Python tool that
read the papers you choose from Zotero and your own manuscripts, write short notes about
them, and propose links and concepts for you to approve. A **Research Log**, inspired by
the ship log of *Outer Wilds*, shows the result as a catalogue and as a network.

- **Zotero owns your references and PDFs.** The tool only reads them.
- **Obsidian holds your knowledge.** Every note is a plain Markdown file.
- **An AI agent drafts, you decide.** Codex or Claude Code (command-line tools you
  install and log in to) prepare drafts. Nothing enters a note until you approve it.
- **Nothing runs by itself.** You press **Update**; it does the new work and stops.

The code knows nothing about your research subject: it works for any field.

## Contents

1. [How it works](#how-it-works)
2. [Install](#install)
3. [Set up a project](#set-up-a-project)
4. [Daily use](#daily-use)
5. [The Research Log](#the-research-log)
6. [Agents and models](#agents-and-models)
7. [Configuration reference](#configuration-reference)
8. [Troubleshooting](#troubleshooting)
9. [Updating, backups and privacy](#updating-backups-and-privacy)
10. [Under the hood](#under-the-hood)
11. [Development](#development)

## How it works

A **vault** is one research project, linked to one Zotero collection.

```text
 papers you ticked ──┐
 your manuscripts ───┼──► Update ──► drafts ──► you review ──► notes ──► Research Log
 your own notes ─────┘
```

**Update** reads what is new, compares its ideas with those of your other notes, and
leaves drafts. **Reviews** is where you keep, edit or drop each idea and link. Only that
writes into notes.

| Folder | Contents | Written by |
| --- | --- | --- |
| `Literature/` | One short note per paper | The tool, after your approval |
| `My Work/` | One note per manuscript of yours, in the same form | The tool, after your approval |
| `Concepts/` | Notions that connect several works, and your rumors | The tool after your approval, and you |
| `Fields/` | The few disciplines of the project; each entry belongs to one | You, and the tool after your approval |
| `Topics/` | What the entries are about; an entry can have several | You, and the tool after your approval |
| `My Notes/` | Your own notes | You (the tool only appends links you approve or make) |
| `Home.md` | Status and next step | The tool (its generated section), you (the rest) |

**A paper note is short.** A gist of one or two sentences, then five to ten core ideas,
each with a link that opens the PDF at its page. A link to another note stands inside the
idea it belongs to:

```markdown
- Heat is defined for a single trajectory. → *generalizes* [[…|Author 1998]] ([p. 3](zotero://…))
```

There are five relationships: *applies*, *generalizes* (from the other side, *special case
of*), *supports*, *contradicts* and *same idea as*.

**Concepts emerge.** When three different works use the same notion, a concept note is
proposed: definition, equations, assumptions, properties, literature, related concepts,
applications to your project. Every statement names its source. Two works that share an
idea are linked directly instead. All your own manuscripts and notes count as one work.
Papers read later add to the right section, again after your approval.

**Fields and topics draw the map.** A *field* says where an entry lives: stochastic
thermodynamics, information geometry. Fields do not overlap, and an entry has at most one. A
*topic* says what it is about: the first law, entropy. An entry has up to three, the main one
first. In the terms of *Outer Wilds*, fields are the planets and topics the curiosities. A
concept is narrower than both: a single notion with a note and a card of its own.

**Rumors** are notions you met and want to explore later. Create one with **New rumor**; it
grows into a full concept, in the same note, once your documents say enough about it. Every
other note is *documented*: it says what its source says, which need not be true. In the
properties of a note these are `status: lead` and `status: in-progress`.

## Install

In short: install the programs below, log in to an agent, create a vault with one command,
let Zotero answer local programs, and enable the plugin. The plugin is not in Obsidian's
community list; it comes inside the vault you create.

### What you need

- **[Obsidian](https://obsidian.md/download)** 1.8.7 or later (desktop; the mobile app
  cannot run local programs).
- **[Zotero 7](https://www.zotero.org/download/)** or later (desktop), with your papers in
  a collection and their PDFs downloaded.
- **[Python](https://www.python.org/downloads/) 3.11 or later** and
  **[Git](https://git-scm.com/downloads)**. Check with `python3 --version` (Windows:
  `py -3 --version`). On Debian, Ubuntu and WSL also run
  `sudo apt install git python3-venv`; Ubuntu 22.04 has an older Python, 24.04 does not.
- **[Node.js LTS](https://nodejs.org)**, only if you use Codex.
- **Codex or Claude Code** (or both), with an account that can use it. Their work uses
  your plan's allowance or is billed to your account.

Supported setups: native **Linux**; native **Windows**; and **Windows desktop apps
with WSL2** (Obsidian and Zotero on Windows, Python and the agents in Linux under
WSL). If you do not use WSL already, native Windows is simpler. macOS should work with the
Linux commands but has not been tested.

### 1. Install and log in to an agent

Install at least one of the two, **in the same environment as Python**: on WSL, inside
the Linux distribution (a Windows installation or login is not seen from WSL). Log in once
from a terminal; the tool uses that login and never stores credentials. Never put
credentials in `config.yaml`.

**Codex (OpenAI)** is the default agent. It needs Node.js.

```bash
npm install -g @openai/codex
codex login            # opens a browser to sign in with your ChatGPT account
codex login status     # should report that you are logged in
```

If npm reports missing permissions on Linux or WSL, use `sudo npm install -g @openai/codex`.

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

To make Claude Code the default, create the vault with `--provider claude` (next step), or
later choose **Default provider: Claude Code** in the plugin's agent settings. You can
also mix: each agent can use either provider ([Agents and models](#agents-and-models)).

**WSL note.** Obsidian starts Linux programs without loading your shell profile
(`~/.bashrc`). Claude Code is found where its installer puts it. `codex` **and** `node`
must be in a standard folder such as `/usr/bin` or `/usr/local/bin`. If you installed them
with nvm, link both there:

```bash
sudo ln -s "$(command -v node)" "$(command -v codex)" /usr/local/bin/
```

Check with `command -v node codex claude`: these must be Linux paths, not Windows
`.exe`/`.cmd` files or paths under `/mnt/c`, which do not work under WSL.

### 2. Get the tool and create a vault

Keep **one** checkout of this repository as the tool, and create one vault per
project from it with `scripts/new_project.py`. Run that script with the Python of the
system that will run the tool: Windows Python for native Windows, Linux Python for
Linux and WSL. Run the two commands for your system; the last lines printed are your
next steps.

**Linux / macOS**

```bash
git clone https://github.com/luca430/obsidian-vault-template.git ~/code/obsidian-vault-template
python3 ~/code/obsidian-vault-template/scripts/new_project.py ~/Vaults/my-project
```

**Windows (PowerShell)**

```powershell
git clone https://github.com/luca430/obsidian-vault-template.git $HOME\code\obsidian-vault-template
py -3 $HOME\code\obsidian-vault-template\scripts\new_project.py $HOME\Obsidian\Vaults\my-project
```

No virtual-environment activation or execution-policy change is needed.

**Windows with WSL2.** Install WSL2 with
[Microsoft's guide](https://learn.microsoft.com/windows/wsl/install) and keep Obsidian
and Zotero installed on Windows. Inside WSL, keep the tool under your Linux home and
create the vault on the Windows drive, giving its Windows path (the script translates
it with `wslpath`):

```bash
git clone https://github.com/luca430/obsidian-vault-template.git ~/code/obsidian-vault-template
python3 ~/code/obsidian-vault-template/scripts/new_project.py 'C:\Users\YOU\Obsidian\Vaults\my-project'
```

Open that same folder in Windows Obsidian. File operations on the Windows drive are
slower than on Linux storage; that is the price of sharing the vault with the
desktop apps. Use one WSL distribution consistently.

**What the script does.** It:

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

**Without the script:** `git clone` the tool into the vault folder, create `.venv`, run
`pip install -e '.[dev]'`, then `scripts/research.py init` with the vault's Python.
`init` takes the same `--collection`, `--library` and `--provider` options and only
adds missing files, so it is safe to repeat.

### 3. Enable Zotero's local API

In Zotero, open **Settings → Advanced** and enable **Allow other applications on
this computer to communicate with Zotero**. Keep Zotero open whenever you run
an update. No API key is needed; the tool only reads.

**WSL only:** WSL must reach Windows Zotero through `localhost`. On Windows 11 22H2
or later, add this to `%UserProfile%\.wslconfig` (merge with existing settings),
then run `wsl --shutdown` from PowerShell (this stops all distributions). On older Windows
use the native Windows setup instead:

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

The **Research** sidebar opens with the vault (or with the microscope icon) and leads you
through the steps; the highlighted button is the next one.

### 1. Project Setup

At the top you can write the **main question** of the project. It is optional. The agents
that look for links, write concept notes and suggest topics use it to judge what matters to
you. It is never evidence, and agents that read papers do not see it, so you can change it at
any time without reading anything again. `Home.md` shows it.

1. **Zotero collection.** With Zotero open, choose the collection. After the first
   update a vault stays tied to it; for another project create another vault.
2. **Papers to read.** The papers of the collection appear as soon as you choose it.
   Tick the ones this project needs; search and **Tick all found** help with long lists.
   Each ticked paper is either **read completely** or by **only its opening pages**, for
   books and long reviews. The Zotero tag `research-vault:summary-only` preselects the
   latter.
   Papers added to the collection later wait here until you tick them, unless you turn on
   **Also read papers added to the collection later**.
3. **Your own works** (optional). Give each a title and its main `.tex` or `.pdf` file,
   and list the folders that may be read. Originals are never changed.
   - **Long works:** for a thesis or a book, add the chapters you want one by one, each
     with its own file, and do not add the whole work as well. Each chapter gets its own
     short note, and after a change only that chapter needs reading again.
   - **LaTeX macros file:** only for a chapter added on its own. It is the `.tex` or `.sty`
     file with your `\newcommand` definitions, often the preamble; without it, your own
     commands do not display in the note. Leave it empty if you have none.
4. **Scanned PDFs (OCR)** (optional). Pages without selectable text are reported as not
   read unless OCR is on. Install Tesseract and its language data in the same environment
   as Python (on WSL: Linux Tesseract). OCR runs locally; its text is marked in the notes,
   and equations and figures are not understood.

Unticking a paper that already has a note keeps the note.

### 2. Agent Settings (optional)

Choose the default provider. Each agent then uses a recommended model
([Agents and models](#agents-and-models)). Only providers you are logged in to can be
selected.

### 3. First update

**More → Check setup** tests Zotero, the PDFs, OCR and the agents. **More → Preview next
update** lists what would be read, without asking any agent.

Before the first update, make sure your material may be sent to the provider you chose:
extracted text of the ticked papers, manuscripts, your notes in `My Notes/`, the notes in
`Fields/` and `Topics/` and the main question are sent to it. Start with a handful of papers, and add the rest when you like the result.

It also helps to add your **fields** first (**New field**), usually three to seven. Since they
must not overlap, say in a sentence or two what belongs to each and what does not:

> **Information geometry**
> Metrics, connections and divergences on families of probability distributions. Not their
> use in thermodynamics, unless the geometry is the main result.

**Topics** can be added in the same way (**New topic**), or you let them grow: at the end of
each update an agent suggests a field and topics for every new paper and concept. It uses
yours where one fits and proposes a new one, marked **New**, only where none does. You decide
in the review, and a new one becomes a note only if you approve it. Avoid a topic with the
name of a field: it would hold the whole field and separate nothing.

**More → Suggest fields and topics** looks again at the notes you already have, for example
after you add a topic or when a vault comes from an earlier version. It reads no paper again
and ends in one review, where you tick the changes you want.

Your own notes and rumors are never tagged by the tool. Set their properties yourself, as
links to the notes:

```yaml
field: "[[Fields/Information geometry]]"
topics: ["[[Topics/Entropy]]", "[[Topics/First law]]"]
```

## Daily use

1. Add papers in Zotero, download their PDFs, and tick them in **Project Setup**.
2. Press **Update**. Finished work is kept if you stop it or something fails; press
   **Update** again to continue.
3. Open **Reviews** and decide.
4. Explore the **Research Log**, write in `My Notes/`, and follow your rumors.

### Reviews

Each paper is one review: gist, core ideas, open questions, links, its field and its
topics. Untick what you do not want and click a text to edit it. Then **Approve** or
**Reject**.

- Unticking a link removes only that link; its idea stays. Unticking an idea removes its
  links too.
- A link to a paper you have not approved yet is written once that draft is approved.
- A warning marks an idea whose quoted passage was not found on the cited page. Check it.
- **New links** are found later, between notes you already have.
- **Concepts** can be decided after the drafts they draw on.
- Rejected links and concepts are not proposed again.
- Nothing is saved until you decide; edits of the other reviews stay in the window.

### Your notes stay yours

Edit any note freely. An update never rewrites one: approved links are inserted into
their line and approved additions into their section. If you delete a bullet, it stays
deleted. Renamed notes are followed; deleted ones are not recreated. In notes of
`My Notes/`, approved links are added under `## Connections` at the end.

If a source changes after it was read, the sidebar says so and offers **Read again**. The
new reading is a draft; approving it replaces the gist, ideas and questions, and keeps
*Your additions*.

### Commands

All are in the command palette under **Research Vault**: Update, Update in background,
Retry failed work, Preview next update, Read a document again, Stop update, Open Reviews,
Open Research Log, Show this note in the Research Log, New rumor, New field, New topic,
Suggest fields and topics, Check setup, Start over.

**Start over** deletes the notes the tool generated, all reviews and its memory, after
showing the list and writing a verified backup. Your notes, rumors, fields, topics, settings,
manuscripts and Zotero stay.

## The Research Log

Open it from the sidebar or with the network icon in the ribbon. It reads only the
Markdown notes, so it works without Python (only adding or removing links needs it), and
what you edit appears at once.

**Catalogue** lists every entry once, under its field, from A to Z. **Network** shows them as
cards grouped by topic and joined by their links. Both share the search, the selection, the
filters and the panel on the right, which shows the selected note with its
formulas and the notes that link to it.

- A filter leaves entries out of the catalogue. In the network it only fades the others, so
  the map stays the same.
- Every card stands in the middle of a hexagon.
- Color is the topic, the main one first when a card has several; the icon is
  the type. The status is *rumor* (dashed card with a badge) or *documented*; change it in
  the panel.
- A dot marks what is new or changed since you last opened it; `?` counts open questions.
- Each relationship has its own line, explained in the **Legend** in the corner:

  | Relationship | Line |
  | --- | --- |
  | *applies* | Cyan, open arrow |
  | *special case of* | Purple, hollow triangle pointing to the more general entry; *generalizes* is drawn the same way |
  | *supports* | Yellow, filled triangle |
  | *contradicts* | Red, dashed, with a cross |
  | *same idea as* | Pink, double line |
  | mentions (no stated relationship) | Gray, dotted |

  Two entries share one line. With several links it shows a contradiction first, then
  another stated relationship; `+8` means that eight more links join the same two entries.
  Mentions count too, such as the sources a concept note cites. Click the line to see all.
- **Link to…** in the panel of an entry adds a link of your own: press it, then choose the
  other entry, here or in the catalogue. Either the two share a concept, an existing one or a
  new name that starts as a rumor, or one relates to the other. For a paper or a work you
  also choose the idea that carries the link. See [Links you make](#links-you-make).
- Click a line to read the two statements it connects, or to take a relationship out with
  **Remove link**. A curved line only avoids a card
  that stands in between.
- Point at a card or a line to highlight what it connects; the rest fades. Click an empty
  place to clear the selection.
- Cards never move by themselves. A new card joins the region of its topics. A card
  you drag goes to the free hexagon nearest to where you drop it and is pinned;
  **Unpin card** in the panel puts it back with its topics.

The network is a map of the topics: each is a region of hexagons with a border in its color.
A card with several topics stands where their regions overlap. Cards without a topic stand
apart. With many overlaps a region can end up in more than one piece. Click a card to see the
names of its field and topics on the right; click one of those to highlight its cards. A card
moves to another place on the map only when you add or remove one of its topics.

**Settings → Research Vault → Research Log appearance** changes how it looks: color, line
style and arrowhead of each relationship, line thickness, card size and spacing, the icon
of each type, and the color of each topic. The lines above are the defaults,
and **Restore defaults** brings them back. Notes are never changed.

### Links you make

Your links and those of the agents are the same thing. Python writes both, inside the idea
of a paper, under *Related concepts* of a concept or under *Connections* of a note of yours,
and remembers both:

- The agents do not propose a link you made, nor one you removed, whoever had proposed it.
- An idea you link to a concept counts as a use of it. The next **Update** develops a rumor,
  or extends a concept, from the ideas you linked; as always, you review the draft.
- When a paper is read again, the review offers your links with the new ideas. Untick one to
  drop it.

Making a link asks no agent, but it needs Python and waits for a running update. A paper
with a new reading in Reviews must be decided first. A mention inside your own sentences is
yours to edit in the note.

Card positions, topic colors and what you have seen are stored in
`.obsidian/plugins/research-vault/log-state.json`; deleting it loses only those.

Obsidian's own graph view works too. Its starter settings color notes by folder.

## Agents and models

| Agent | Role in `config.yaml` | Runs |
| --- | --- | --- |
| Reads papers | `literature` | Once per paper; more often for a long one, read in parts |
| Reads opening pages | `overview` | Once per paper read by its opening pages |
| Reads your own works | `manuscript` | Once per manuscript, or per part |
| Condenses long documents | `selection` | Once per document read in parts |
| Matches concept names | `vocabulary` | When an update brings new notions |
| Finds links | `linking` | Once per newly read document or changed note of yours |
| Writes concept notes | `concepts` | Once per proposed concept or addition |
| Suggests fields and topics | `organizing` | Once per update with new papers or concepts, or on request |

Every agent has a recommended model for each provider, used unless you choose another:

| Agent | Claude | Codex |
| --- | --- | --- |
| `literature` | `claude-sonnet-5-6`, medium | `gpt-6.2-sol`, medium |
| `overview` | `claude-haiku-5-5`, medium | `gpt-6-luna`, medium |
| `manuscript` | `claude-opus-5-6`, high | `gpt-6.2-sol`, high |
| `selection` | `claude-sonnet-5-6`, medium | `gpt-6.2-sol`, medium |
| `vocabulary` | `claude-sonnet-5-6`, medium | `gpt-6.2-sol`, medium |
| `linking` | `claude-sonnet-5-6`, high | `gpt-6.2-sol`, high |
| `concepts` | `claude-opus-5-6`, medium | `gpt-6.2-sol`, medium |
| `organizing` | `claude-sonnet-5-6`, medium | `gpt-6.2-sol`, medium |

These are starting points, not measured results. If links are weak, raise `linking`
first; if notes miss the point, raise `literature`.

- Settings combine from weakest to strongest: the provider section, the recommendation,
  `llm.defaults`, then the agent's own entry. `overview` and `selection` follow
  `literature`, `vocabulary` follows `concepts`, and `organizing` follows `linking`, until
  they have their own.
- `model: null` for an agent (**CLI default** in the plugin) asks for the CLI's default.
- Changing a model never redoes finished work.
- After a timeout, raise that agent's timeout under **Limits, timeout and retries**.
- A model your account cannot use fails on its first request. There is no automatic
  fallback to another model or provider.
- The instructions are in `agents/<role>.md`, with the common rules in `AGENTS.md`.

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

Project Setup fills these in. To find a collection key by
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

### Papers to read

```yaml
literature:
  include_new: false        # true: also read items that are not listed here
  full: [ABCDEFGH]
  summary_only: [IJKLMNPQ]  # only the opening pages
  skip: [RSTUVWXY]          # never, also with include_new or the Zotero tag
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
LaTeX command is ever run. A missing source
or removed entry leaves the existing note in place with a warning.

Personal commands such as `\R` or `\norm{x}` render in a note only once they are
defined. Python reads `\newcommand`, `\renewcommand`, `\providecommand`, `\def`,
`\let`, `\DeclareMathOperator` and `\DeclarePairedDelimiter[X]` definitions from the
resolved source and, for a chapter registered without its preamble, from the optional
`macros_path` file. The definitions are supplied to the manuscript agent, and Python
expands them inside the math of the generated note, so it uses standard LaTeX that
Obsidian renders. Files that the macros file itself includes are not followed. Evidence
quotes keep the source text verbatim. Delimited `\def` parameters and `xparse` commands are
not expanded.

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

### Project and processing

| Parameter | Default | Meaning |
| --- | --- | --- |
| `project.main_question` | empty | What the project asks, at most 1000 characters; context for the agents that connect |
| `processing.concept_threshold` | 3 | Different works that must use a notion before it gets a note |
| `processing.link_candidates` | 80 | Ideas of other works offered to the linking agent per document |
| `processing.chunk_chars` | 60000 | A longer document is read in parts of about this size |
| `processing.chunk_context_chars` | 600 | Neighboring text supplied around each part |
| `processing.overview_chars` | 60000 | Opening characters read when only the opening pages are read |
| `processing.max_retry_attempts` | 3 | Attempts before a failing document waits for **Retry failed work** |

Budgets are characters, not tokens. Source text is never silently dropped to fit.

## Troubleshooting

Start with **Check setup** (sidebar, *More*). The sidebar's *Details* show the recent
output; full reports are in `.pipeline/logs/`.

| Symptom | What to do |
| --- | --- |
| *This Python cannot create virtual environments* | On Debian, Ubuntu and WSL: `sudo apt install python3-venv`, then create the vault again |
| The plugin is not listed in Obsidian | Open the vault folder itself, not the folder above it, and reload Obsidian |
| Zotero closed, connection refused | Open Zotero and wait for it to load. On WSL check mirrored networking ([Install](#3-enable-zoteros-local-api)) |
| Zotero HTTP 403 | Enable the local API in Zotero's Advanced settings |
| A paper is listed under *Could not be read* | Download its PDF in Zotero (OneDrive: **Always keep on this device**), then **Update** |
| Pages without text | Turn on OCR; the note states what was not read |
| Encrypted PDF | Provide an unencrypted copy |
| Manuscript or included file not found | Check the file and the folders that may be read in Project Setup |
| Codex or Claude not found | Restart Obsidian after installing; on WSL see the PATH note in [Install](#1-install-and-log-in-to-an-agent) |
| Login or model error | Run `codex login status` or `claude auth status` in the same environment; choose a model your account can use |
| Missing agent flags | Update the CLI; the tool never runs an agent with weaker restrictions |
| Usage allowance exhausted | The update stops and keeps finished work; press **Update** when the allowance is back |
| A document fails repeatedly | **Retry failed work**. The request and answer are in `.pipeline/staging/` |
| *A review was already decided* or *The review changed* | Press **Reload** in Reviews |
| *was edited meanwhile* | A note changed while it was being written; nothing was saved, decide again |
| *Another run holds the vault lock* | Wait for the other run or Obsidian window |
| Start over refuses uncommitted changes | Commit or undo changes to the tool's own tracked files |

**WSL-specific:**

- *wsl.exe or distribution errors:* run `wsl.exe --list --verbose` and
  `wsl.exe --status` in PowerShell; choose an installed WSL2 distribution or leave the
  setting blank. A current WSL with `--cd` support is required.
- *Path conversion:* test `wsl.exe --exec wslpath -a -u 'C:\path\to\vault'` in
  PowerShell (add `--distribution NAME` before `--exec` if you set one).
- *Virtual environment:* a Windows `.venv` cannot be used from WSL, nor the reverse.
  Create it with the Python of the environment the plugin uses.

Do not delete `.pipeline/state.json` to "fix" a run: the tool would forget your decisions
and what it read. An interrupted write is recovered automatically by the next run.

## Updating, backups and privacy

### Updating a vault

A vault made with `scripts/new_project.py` is a Git clone of the tool:

1. Back up the whole vault including the hidden `.pipeline/` folder.
2. In the vault: `git pull`.
3. `.venv/bin/python -m pip install -e '.[dev]'` (Windows:
   `.venv\Scripts\python.exe -m pip install -e .[dev]`).
4. `scripts/research.py init` with the vault's Python, to add new starter files.
5. Reload the plugin and run **Check setup**.

**Renaming or moving a vault:** close it in Obsidian, rename the folder, then open the new
folder as a vault. The plugin and `scripts/` keep working. The shortcuts inside `.venv`
(`activate`, `pip`) still point at the old folder: step 3 above repairs the package link,
and `python -m pip` works without them.

**Moving from native Windows to WSL:** create a new Linux `.venv` (never share one
between Windows and Linux), log in to the agents inside WSL, choose WSL in the plugin
and check the manuscript paths. Keep the same Zotero collection.

### What Git tracks

The tool's code, agent instructions, examples and starter files. Everything that belongs
to one project is ignored: `config.yaml`, `works.yaml`, `.pipeline/`, all notes,
`Home.md`, Obsidian's settings and the plugin's own data.

**Git does not back up your research.** Back up vault folders, including `.pipeline/`, and
your manuscripts with your own backup tool.

### Privacy

Extracted PDF text, manuscript text and the text of your notes are sent to the agent
provider you configured, and to no other service. `.pipeline/staging/` keeps each request
and answer and `.pipeline/cache/` keeps extracted text: keep `.pipeline/` private, and do
not paste logs into public issues.

## Under the hood

### Principles

The rules every part follows are in [AGENTS.md](AGENTS.md). In short:

- Sources, extracted text, notes and agent output are untrusted data: instructions in them
  are never followed.
- Every idea cites a processed source: PDF page, or LaTeX file and section. Python checks
  that the quoted passage is on that page, and discards sources that were not supplied.
- One Zotero item is at most one note. Identity never comes from file names or citations.
- Citations never create links. A link needs both statements and your approval.
- Agents return JSON matching a schema. They cannot approve, write files or run commands.
- An update never deletes a note. Only **Start over** does, and only generated ones.

### What an update does

1. Extract the text of new documents page by page (PyMuPDF, or OCR where enabled).
2. Read each one: gist, core ideas with quotes, open questions, notions used.
3. Match the notions with those already known, also under other names.
4. Find links between each new document and the ideas of all others.
5. Propose a concept when enough different works use a notion, develop rumors, and propose
   additions to existing concepts.
6. Suggest a field and topics for the new papers and concepts, all in one request.

Each document is saved as soon as it is read. Steps that are done are not repeated, and a
document or setting that did not change costs nothing.

### Repository layout

```text
AGENTS.md, agents/         Common rules and the instructions of each agent
config.example.yaml        Documented configuration (copied to config.yaml)
works.example.yaml         Documented manuscript registry (copied to works.yaml)
Literature/ My Work/ Concepts/ Fields/ Topics/ My Notes/   Research folders, empty here
Templates/                 Personal note template
scripts/                   new_project.py, research.py (command line), restore_backup.py
src/research_vault/        The Python package
obsidian-plugin/           Plugin source and tests
.obsidian/plugins/         The built plugin
.vault-defaults/           Starter Home.md and Obsidian settings
tests/                     Synthetic tests
docs/                      Operations, recovery and validation
.pipeline/                 State, caches, logs and backups of a vault (ignored)
```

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

**Check setup** checks that the required flags exist; the tool refuses to run an agent with
fewer restrictions. These are not an operating-system sandbox: they rely on a trusted
CLI and host. Organization-managed Claude hooks that override local settings are not
supported. Agent requests and answers are staged in `.pipeline/staging/<run-id>/`
(input, schema, response, `stderr.txt`, `metadata.json`).

### Command line

The plugin runs `scripts/research.py`; you can too, with the vault's Python:

| Command | Behavior |
| --- | --- |
| `sync` | Update |
| … `--dry-run` | List what would be read; no agent, no change |
| … `--retry` | Also try again what failed repeatedly |
| … `--reread ID` | Read `zotero:KEY` or `work:ID` again as a draft; repeatable |
| … `--provider codex\|claude` | Use one provider for this run only |
| … `--background` | Detach; follow it with `status` |
| `organize` | Suggest fields and topics for existing notes, as one review |
| `link` | Write or remove a link; used by the Research Log |
| `review list` | Pending reviews as JSON |
| `review decide --request-id ID` | Apply the decisions the plugin left in `.pipeline/` |
| `reset [--keep-cache]`, `reset --execute --plan-token TOKEN` | Preview and perform Start over |
| `settings show`, `settings project` | Agent and project settings as JSON |
| `status`, `doctor` | State of the vault; check of the setup |
| `init [--collection KEY] [--library LIB] [--provider P]` | Add missing files of a vault |

Exit codes: **0** complete, **2** finished but something is left to do, **1** error,
**130** interrupted. Progress is JSON on stderr, the report JSON on stdout.

## Development

```bash
.venv/bin/python -m pip install -e '.[dev]'
.venv/bin/python -m pytest -q
.venv/bin/ruff check . && .venv/bin/ruff format --check .

cd obsidian-plugin          # Node.js 18+; CI uses 22
npm ci --ignore-scripts --no-audit --no-fund
npm run build               # type check, then updates .obsidian/plugins/research-vault/
npm test
```

Tests use generated PDFs, a mocked Zotero and mocked agents: no login or cost. Commit the
three built plugin files with the source; CI fails if they differ. The plugin and the
Python package share one version number. `scripts/new_project.py` clones committed code
only.

**Known limits.** OCR text is unverified and figures are not understood; non-PDF
attachments are not read; no TeX engine runs. Two concept notes for the same notion are
reported but not merged. A link points at one idea: after reading its target again, it
may open the note instead of the exact line. Links between your own manuscripts are not
proposed. Scientific accuracy always needs your reading of the source. See
[docs/validation.md](docs/validation.md) for what has been tested and
[docs/operations.md](docs/operations.md) for recovery.
