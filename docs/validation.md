# What has been tested

## Automated tests

Run on Linux (WSL2) with synthetic PDFs, a mocked Zotero and mocked agents:

- **Python: 306 tests.** They cover complete updates from documents to notes; that an update
  writes no note before approval; links that wait for the other note; concepts from three
  works, with own chapters counted once; rumors that develop in place; additions to existing
  concepts; edited, renamed and deleted notes; interrupted and resumed runs; allowance and
  retry limits; re-reading; paper choice; fields and topics suggested, chosen, created and applied to
  existing notes; the main question; OCR and unread pages; quotes that are not on the
  cited page; invented sources; settings; both agent command lines; transactions, locks,
  backup, start over and restore.
- **Plugin: 85 tests** with a mocked Obsidian: command arguments, native and WSL execution,
  the guided sidebar, project setup and paper choice, reviews and their decisions, reading
  notes into the Research Log, stable card positions, the map of topics, the
  catalogue by field, filters that fade or exclude, stored state, and both views.
- Ruff, the strict TypeScript check and the plugin build.

Before fields and topics replaced the central questions, the Research Log, Reviews, Project
Setup and sidebar were also rendered in a browser from
notes that the Python code had written, in a light and a dark theme, with a stand-in for
Obsidian.

## Used on a real project

One small project (two papers and two chapters) was set up, updated, reviewed and explored
in Obsidian on Windows, with Zotero on Windows and Python, Codex and Claude Code in WSL2.
This was ordinary use by one person, not a systematic test.

## Not tested here

- Obsidian on native Linux or macOS, and the whole tool on native Windows outside the
  automated tests.
- Large collections, and how good gists, links and concepts are in general: judge them on
  your own papers.
- Real Tesseract recognition.
- Every appearance setting inside a real Obsidian window.

## Checklist for a first real project

1. Create a new vault, open it, enable the plugin. The sidebar opens and highlights
   **Project Setup**.
2. Choose the collection. The papers appear before saving. Tick three to five that you know
   well, and save.
3. **More → Check setup** reports no blocking problem.
4. **New field** and **New topic**: add one or two of each.
5. **More → Preview next update** lists exactly the ticked papers.
6. **Update**. Progress moves; **Stop** ends it, and a second **Update** continues.
7. In **Reviews**, compare one paper with its PDF: is the gist right, are these the core
   ideas, does each page link open the right page, are the links real?
8. Untick one idea and one link, edit a text, approve. The note contains exactly that.
9. Edit the note by hand and press **Update** again: nothing is read, nothing changes.
10. Open the **Research Log**: switch between both modes, drag a card, click a line, close
    and reopen Obsidian. Positions and selection are kept.
11. Add a rumor, tick another paper, update and approve. The new card stands near what it
    connects to and no other card moved.

## Limits by design

- Page numbers are PDF pages, which can differ from printed ones.
- A quote found on the page proves where an idea comes from, not that it is right.
- Linking compares an idea with a limited number of candidates; a missing link proves
  nothing.
- Two concept notes for the same notion are reported, not merged.
- Backups are local. The lock does not coordinate several computers sharing one vault
  through a cloud folder.
