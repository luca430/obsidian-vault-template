# What has been tested

## Automated tests

Run on Linux (WSL2) with synthetic PDFs, a mocked Zotero and mocked agents:

- **Python: 288 tests.** They cover complete updates from documents to notes; that an update
  writes no note before approval; links that wait for the other note; concepts from three
  works, with own chapters counted once; leads that develop in place; additions to existing
  concepts; edited, renamed and deleted notes; interrupted and resumed runs; allowance and
  retry limits; re-reading; paper choice; OCR and unread pages; quotes that are not on the
  cited page; invented sources; settings; both agent command lines; transactions, locks,
  backup, start over and restore.
- **Plugin: 76 tests** with a mocked Obsidian: command arguments, native and WSL execution,
  the guided sidebar, project setup and paper choice, reviews and their decisions, reading
  notes into the Research Log, stable card positions, stored state, and both views.
- Ruff, the strict TypeScript check and the plugin build.

The Research Log, Reviews, Project Setup and sidebar were also rendered in a browser from
notes that the Python code had written, in a light and a dark theme, with a stand-in for
Obsidian.

## Not tested here

- The plugin inside a real Obsidian window, including formulas, icons, themes and dragging.
- Reading papers from a real Zotero library: only listing collections and papers, saving
  the choice and previewing an update were checked against a running Zotero.
- Real answers of Codex or Claude for the v2 instructions. The
  quality of gists, links and concepts can only be judged on your own papers.
- Real Tesseract recognition, and the plugin starting Python through `wsl.exe`.
- The CI matrix (Windows; Python 3.11 and 3.13).

## Checklist for a first real project

1. Create a new vault, open it, enable the plugin. The sidebar opens and highlights
   **Project Setup**.
2. Choose the collection. The papers appear before saving. Tick three to five that you know
   well, and save.
3. **More → Check setup** reports no blocking problem.
4. **New question**: add one or two central questions.
5. **More → Preview next update** lists exactly the ticked papers.
6. **Update**. Progress moves; **Stop** ends it, and a second **Update** continues.
7. In **Reviews**, compare one paper with its PDF: is the gist right, are these the core
   ideas, does each page link open the right page, are the links real?
8. Untick one idea and one link, edit a text, approve. The note contains exactly that.
9. Edit the note by hand and press **Update** again: nothing is read, nothing changes.
10. Open the **Research Log**: switch between both modes, drag a card, click a line, close
    and reopen Obsidian. Positions and selection are kept.
11. Add a lead, tick another paper, update and approve. The new card stands near what it
    connects to and no other card moved.

## Limits by design

- Page numbers are PDF pages, which can differ from printed ones.
- A quote found on the page proves where an idea comes from, not that it is right.
- Linking compares an idea with a limited number of candidates; a missing link proves
  nothing.
- Two concept notes for the same notion are reported, not merged.
- Backups are local. The lock does not coordinate several computers sharing one vault
  through a cloud folder.
