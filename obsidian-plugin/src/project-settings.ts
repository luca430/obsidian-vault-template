import { App, Modal, Notice, Setting } from 'obsidian';
import { keepScroll, section } from './dom';
import { CollectionChoice } from './execution';
import { RecordValue, isRecord, redact } from './protocol';

const text = (value: unknown): string => typeof value === 'string' ? value : '';
const list = (value: unknown): string[] => Array.isArray(value) ? value.map(text).filter(Boolean) : [];
const records = (value: unknown): RecordValue[] => Array.isArray(value) ? value.filter(isRecord) : [];
const zoteroKey = /^[A-Z0-9]{8}$/;
const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
// How a chosen paper is read. A paper that is not chosen is absent from the map.
export type Reading = 'full' | 'opening';
const pageSize = 100;
type Shown = 'all' | 'chosen' | 'other';

/** The lists Python stores, from what is ticked. Keys outside the visible list are kept. */
export function paperLists(
  papers: RecordValue[], chosen: Map<string, Reading>, includeNew: boolean,
  saved: { full: string[]; summary_only: string[]; skip: string[] },
): { full: string[]; summary_only: string[]; skip: string[] } {
  const known = new Set(papers.map(row => text(row.key)));
  const result = {
    full: saved.full.filter(key => !known.has(key)),
    summary_only: saved.summary_only.filter(key => !known.has(key)),
    skip: saved.skip.filter(key => !known.has(key)),
  };
  for (const row of papers) {
    const key = text(row.key), reading = chosen.get(key);
    if (reading === 'full') result.full.push(key);
    else if (reading === 'opening') result.summary_only.push(key);
    // Otherwise it would be read anyway: every paper is, or its Zotero tag asks for it.
    else if (includeNew || row.tagged === true) result.skip.push(key);
  }
  return result;
}

/** A short, stable name for a newly registered work. */
export function workId(title: string, taken: string[]): string {
  const base = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'work';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

export class ProjectSettingsModal extends Modal {
  private zotero: RecordValue;
  private library: string;
  private question: string;
  private catalog: RecordValue;
  private works: RecordValue[];
  private savedWorks: Set<RecordValue>;
  private roots: string;
  private ocr: RecordValue;
  private papers: RecordValue[] = [];
  // Papers whose saved choice was already taken over; later edits of them are the user's.
  private seen = new Set<string>();
  private chosen = new Map<string, Reading>();
  private includeNew: boolean;
  private papersMessage = '';
  private filter = '';
  private shown: Shown = 'all';
  private limit = pageSize;
  private expanded = new Set<string>();
  private refreshRows: () => void = () => {};
  private busy = false;
  private closed = false;

  constructor(
    app: App, private report: RecordValue,
    private browse: (library: string) => Promise<RecordValue | undefined>,
    private readPapers: (collection: CollectionChoice) => Promise<RecordValue | undefined>,
    private save: (request: RecordValue) => Promise<RecordValue | undefined>,
    private saved?: () => void,
  ) {
    super(app);
    this.zotero = isRecord(report.zotero) ? { ...report.zotero } : {};
    this.library = text(this.zotero.library) || 'users/0';
    this.question = text(report.main_question);
    this.catalog = report;
    this.works = records(report.works).map(work => ({ ...work }));
    this.savedWorks = new Set(this.works);
    this.roots = list(report.source_roots).join('\n');
    this.includeNew = report.include_new === true;
    const ocr = isRecord(report.ocr) ? report.ocr : {};
    this.ocr = { ...ocr, dpi: String(ocr.dpi ?? ''), timeout_seconds: String(ocr.timeout_seconds ?? '') };
    this.usePapers(report);
  }

  onOpen(): void {
    this.render();
    // The window opens at once; Zotero is asked while the rest can already be read.
    if (this.report.collection_locked !== true) void this.loadCollections(true);
    else void this.loadPapers();
  }
  onClose(): void { this.closed = true; this.contentEl.empty(); }

  private collection(): string {
    const key = text(this.zotero.collection_key);
    return zoteroKey.test(key) ? key : '';
  }

  private async loadCollections(thenPapers: boolean): Promise<void> {
    await this.run(async () => {
      const report = await this.browse(this.library);
      if (report) this.catalog = report;
    });
    if (thenPapers && !this.closed) await this.loadPapers();
  }

  private async loadPapers(): Promise<void> {
    const collection = this.collection();
    if (!collection) return;
    this.papersMessage = 'Reading the papers of this collection from Zotero…';
    await this.run(async () => {
      try {
        const report = await this.readPapers({
          library: text(this.zotero.library), collection, subcollections: this.zotero.include_subcollections === true,
        });
        this.papersMessage = '';
        if (report) this.usePapers(report);
        else this.papersMessage = 'The papers could not be read. See the Research sidebar, then press Reload papers.';
      } catch (error) { this.papersMessage = ''; throw error; }
    });
  }

  private usePapers(report: RecordValue): void {
    this.papers = records(report.literature);
    const full = new Set(list(this.report.full)), opening = new Set(list(this.report.summary_only)), skip = new Set(list(this.report.skip));
    for (const row of this.papers) {
      const key = text(row.key);
      if (this.seen.has(key)) continue;
      this.seen.add(key);
      // The same precedence as in Python.
      if (skip.has(key)) continue;
      if (opening.has(key) || (row.tagged === true && !full.has(key))) this.chosen.set(key, 'opening');
      else if (full.has(key) || this.includeNew) this.chosen.set(key, 'full');
    }
    if (typeof report.literature_error === 'string') {
      this.papersMessage = `Zotero could not be read (${redact(report.literature_error)}). Showing only papers already read.`;
    }
  }

  private render(): void { keepScroll(this.contentEl, () => this.build()); }

  private build(): void {
    const el = this.contentEl; el.empty();
    el.createEl('h2', { text: 'Project setup' });
    new Setting(el).setName('Main question').setDesc('Optional. What the project asks, in a sentence or two. The agents that link, write concepts and choose topics use it to judge what matters; it is never evidence, and changing it reads nothing again.')
      .addTextArea(input => { input.setPlaceholder('For example, how do cities change the local climate?').setValue(this.question).setDisabled(this.busy).onChange(value => { this.question = value; }); input.inputEl.addClass('research-vault-question'); });
    this.buildCollection(el);
    this.buildPapers(el);
    this.buildWorks(el);
    this.buildOcr(section(el, 'Scanned PDFs (OCR)', this.expanded));
    // Always in view, so choices in a long list are saved without scrolling.
    const footer = el.createDiv({ cls: 'research-vault-modal-footer' });
    new Setting(footer).setDesc(this.busy ? 'Working…' : '')
      .addButton(button => button.setButtonText('Cancel').onClick(() => this.close()))
      .addButton(button => button.setButtonText('Save').setCta().setDisabled(this.busy).onClick(() => { void this.persist(); }));
  }

  private buildCollection(el: HTMLElement): void {
    const locked = this.report.collection_locked === true;
    el.createEl('h3', { text: '1. Zotero collection' });
    if (locked) el.createEl('p', { text: 'This vault belongs to its collection. Use a new vault for another project.', cls: 'setting-item-description' });
    if (this.report.collection_needs_repair === true) {
      el.createEl('p', { text: 'The configuration no longer matches the collection this vault was built from. Choose the original library, collection and subcollection setting.' });
    }
    const choices = records(this.catalog.collections);
    const sameLibrary = text(this.catalog.collection_library) === text(this.zotero.library);
    const selected = sameLibrary ? this.collection() : '';
    new Setting(el).setName('Collection').setDesc('Zotero must be open, with “Allow other applications to communicate with Zotero” enabled in its advanced settings.')
      .addDropdown(input => {
        input.addOption('', 'Choose a collection');
        if (selected && !choices.some(row => row.key === selected)) input.addOption(selected, selected);
        for (const row of choices) input.addOption(text(row.key), text(row.name));
        input.setValue(selected).setDisabled(locked || this.busy || !choices.length).onChange(value => {
          this.zotero.collection_key = value;
          this.zotero.library = this.catalog.collection_library;
          this.papers = []; this.limit = pageSize;
          if (value) void this.loadPapers(); else this.render();
        });
      })
      .addButton(button => button.setButtonText('Reload').setDisabled(locked || this.busy).onClick(() => { void this.loadCollections(false); }));
    if (typeof this.catalog.collection_error === 'string') {
      el.createEl('p', { text: `Zotero could not be reached: ${redact(this.catalog.collection_error)}`, cls: 'research-vault-warning' });
    }
    new Setting(el).setName('Include subcollections').addToggle(input => input
      .setValue(this.zotero.include_subcollections === true).setDisabled(locked || this.busy)
      .onChange(value => { this.zotero.include_subcollections = value; void this.loadPapers(); }));
    if (!locked) {
      const group = section(el, 'Group library', this.expanded);
      new Setting(group).setName('Library').setDesc('users/0 is My Library; a group library is groups/<id>. Press Load after changing it.')
        .addText(input => input.setValue(this.library).setDisabled(this.busy).onChange(value => { this.library = value.trim(); }))
        .addButton(button => button.setButtonText('Load').setDisabled(this.busy).onClick(() => { void this.loadCollections(false); }));
    }
  }

  private buildPapers(el: HTMLElement): void {
    el.createEl('h3', { text: '2. Papers to read' });
    el.createEl('p', { text: 'Tick the papers this project needs. “Only opening pages” suits books and long reviews: a short overview at low cost, with few links. Unticking a paper that already has a note keeps the note.', cls: 'setting-item-description' });
    if (this.papersMessage) el.createEl('p', { text: this.papersMessage });
    if (!this.collection()) { el.createEl('p', { text: 'Choose a collection first.' }); return; }
    const tools = new Setting(el.createDiv());
    const count = el.createEl('p');
    const rows = el.createDiv();
    const refresh = this.refreshRows = () => { keepScroll(rows, () => this.buildRows(rows)); count.setText(this.summary()); };
    tools.addText(input => input.setPlaceholder('Search title, author or year').setValue(this.filter).onChange(value => {
      this.filter = value; this.limit = pageSize; refresh();
    })).addDropdown(input => input.addOption('all', 'All').addOption('chosen', 'Ticked').addOption('other', 'Not ticked')
      .setValue(this.shown).onChange(value => { this.shown = value as Shown; this.limit = pageSize; refresh(); }))
      .addButton(button => button.setButtonText('Tick all found').setDisabled(this.busy).onClick(() => {
        for (const row of this.matches()) if (!this.chosen.has(text(row.key))) this.chosen.set(text(row.key), row.tagged === true ? 'opening' : 'full');
        refresh();
      })).addButton(button => button.setButtonText('Untick all found').setDisabled(this.busy).onClick(() => {
        for (const row of this.matches()) this.chosen.delete(text(row.key));
        refresh();
      })).addButton(button => button.setButtonText('Reload papers').setDisabled(this.busy).onClick(() => { void this.loadPapers(); }));
    refresh();
    new Setting(el).setName('Also read papers added to the collection later')
      .setDesc('Off: a paper added in Zotero waits here until you tick it. On: the next Update reads it, except the ones you untick now.')
      .addToggle(input => input.setValue(this.includeNew).setDisabled(this.busy).onChange(value => { this.includeNew = value; }));
  }

  private summary(): string {
    const here = this.papers.filter(row => this.chosen.has(text(row.key)));
    const unread = here.filter(row => !row.read_as).length;
    return `${here.length} of ${plural(this.papers.length, 'paper')} ticked${unread ? `; the next Update reads ${unread}` : ''}.`;
  }

  private matches(): RecordValue[] {
    const words = this.filter.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return this.papers.filter(row => {
      const ticked = this.chosen.has(text(row.key));
      if (this.shown !== 'all' && ticked !== (this.shown === 'chosen')) return false;
      const all = [row.title, row.byline, row.key].map(text).join(' ').toLocaleLowerCase();
      return words.every(word => all.includes(word));
    });
  }

  /** Rebuilds only the rows, so typing in the search field keeps its focus. */
  private buildRows(el: HTMLElement): void {
    el.empty();
    const matches = this.matches();
    for (const row of matches.slice(0, this.limit)) {
      const key = text(row.key), reading = this.chosen.get(key);
      const state = row.read_as === 'full' ? 'read' : row.read_as === 'summary_only' ? 'opening pages read' : '';
      const setting = new Setting(el).setName(text(row.title) || key)
        .setDesc([text(row.byline), state, row.tagged === true ? 'tagged for opening pages in Zotero' : ''].filter(Boolean).join(' · '));
      if (reading) {
        setting.addDropdown(input => input.addOption('full', 'Read completely').addOption('opening', 'Only opening pages')
          .setValue(reading).setDisabled(this.busy).onChange(value => { this.chosen.set(key, value as Reading); }));
      }
      setting.addToggle(input => input.setValue(!!reading).setDisabled(this.busy).onChange(value => {
        if (value) this.chosen.set(key, row.tagged === true ? 'opening' : 'full'); else this.chosen.delete(key);
        this.refreshRows();
      }));
    }
    if (!matches.length) el.createEl('p', { text: this.papers.length ? 'No paper matches.' : 'No papers to show yet.' });
    if (matches.length > this.limit) {
      new Setting(el).setName(`${matches.length - this.limit} more`).addButton(button => button.setButtonText('Show more').onClick(() => {
        this.limit += pageSize; this.refreshRows();
      }));
    }
  }

  private buildWorks(el: HTMLElement): void {
    el.createEl('h3', { text: '3. Your own works (optional)' });
    el.createEl('p', { text: 'Theses, drafts and papers of yours, as LaTeX or PDF. They are read like papers but count together as one work, and are never changed.', cls: 'setting-item-description' });
    if (this.works.length) {
      new Setting(el).setName('Folders that may be read').setDesc('One per line. Every file below, and what it includes, must be inside one of them.')
        .addTextArea(input => input.setValue(this.roots).setDisabled(this.busy).onChange(value => { this.roots = value; }));
    }
    for (const [index, work] of this.works.entries()) {
      const group = section(el, text(work.title) || `New work ${index + 1}`, this.expanded, `work ${index}`);
      const field = (key: string, name: string, description = '') => new Setting(group).setName(name).setDesc(description)
        .addText(input => input.setValue(text(work[key])).setDisabled(this.busy).onChange(value => {
          if (value.trim() || key !== 'macros_path') work[key] = value.trim(); else delete work[key];
        }));
      field('title', 'Title');
      field('source_path', 'File', 'The main .tex file, or a .pdf; an absolute path or one relative to the vault.');
      field('document_type', 'Kind', 'For example thesis, manuscript or report.');
      field('status', 'State', 'For example draft or submitted.');
      field('macros_path', 'LaTeX macros file', 'Only for a chapter registered on its own: the file that defines its commands.');
      new Setting(group).setName('Remove').setDesc('It is no longer read. Its note and your file stay.')
        .addButton(button => button.setButtonText('Remove').setDisabled(this.busy).onClick(() => {
          this.works.splice(index, 1); this.expanded.delete(`work ${index}`); this.render();
        }));
    }
    new Setting(el).addButton(button => button.setButtonText('Add a work').setDisabled(this.busy).onClick(() => {
      this.works.push({ id: '', title: '', document_type: 'manuscript', status: 'draft', source_type: 'latex', source_path: '' });
      this.expanded.add(`work ${this.works.length - 1}`); this.render();
    }));
  }

  private buildOcr(el: HTMLElement): void {
    const ocr = this.ocr;
    el.createEl('p', { text: 'Reads pages without selectable text with Tesseract on this computer; nothing is uploaded. Recognized text is marked as such in the notes, and figures are not interpreted.' });
    const check = isRecord(this.report.ocr_check) ? this.report.ocr_check : {};
    const languages = list(check.languages);
    el.createEl('p', { text: typeof check.error === 'string'
      ? `Tesseract cannot be used: ${redact(check.error)}`
      : `Tesseract found at ${text(check.executable)}. Languages: ${languages.join(', ') || 'none'}.` });
    const documents = records(this.report.ocr_documents);
    if (documents.length) {
      el.createEl('p', { text: 'Documents with such pages:' });
      const rows = el.createEl('ul');
      for (const row of documents) {
        const missing = Number(row.missing_pages) || 0, recognized = Number(row.ocr_pages) || 0;
        rows.createEl('li', { text: `${text(row.title)}: ${[missing ? `${plural(missing, 'page')} not read` : '', recognized ? `${recognized} read by OCR` : ''].filter(Boolean).join(', ')}` });
      }
    }
    new Setting(el).setName('Use OCR').setDesc('A long scanned book can take many minutes the first time.')
      .addToggle(input => input.setValue(ocr.enabled === true).setDisabled(this.busy).onChange(value => { ocr.enabled = value; }));
    for (const [key, name, description] of [
      ['language', 'Languages', 'Tesseract codes joined with +, such as eng+ita.'],
      ['executable', 'Tesseract', 'A command or the path of the executable, without arguments.'],
      ['dpi', 'Resolution (DPI)', 'Up to 600; higher reads small print better and takes longer.'],
      ['timeout_seconds', 'Time limit per page (seconds)', ''],
    ] as const) {
      new Setting(el).setName(name).setDesc(description).addText(input => input.setValue(text(ocr[key])).setDisabled(this.busy)
        .onChange(value => { ocr[key] = value.trim(); }));
    }
  }

  private request(): RecordValue {
    const whole = (value: unknown, label: string, max = Infinity): number => {
      const number = Number(value);
      if (!Number.isInteger(number) || number <= 0 || number > max) throw new Error(`${label} must be a whole number above 0${max < Infinity ? ` and at most ${max}` : ''}.`);
      return number;
    };
    const works = this.works.map(work => ({ ...work }));
    for (const [index, work] of works.entries()) {
      if (!text(work.title) || !text(work.source_path)) throw new Error(`Give work ${index + 1} a title and a file, or remove it.`);
      if (/\.pdf$/i.test(text(work.source_path))) work.source_type = 'pdf';
      else if (/\.tex$/i.test(text(work.source_path))) work.source_type = 'latex';
      else throw new Error(`${text(work.title)}: choose a .tex or .pdf file.`);
      if (!this.savedWorks.has(this.works[index])) {
        work.id = workId(text(work.title), works.filter(other => other !== work).map(other => text(other.id)));
      }
    }
    const before = isRecord(this.report.zotero) ? this.report.zotero : {};
    const moved = ['library', 'collection_key', 'include_subcollections'].some(key => this.zotero[key] !== before[key]);
    // Choices of another collection's papers have no meaning in this one.
    const elsewhere = this.zotero.collection_key !== before.collection_key;
    const saved = elsewhere ? { full: [], summary_only: [], skip: [] }
      : { full: list(this.report.full), summary_only: list(this.report.summary_only), skip: list(this.report.skip) };
    return {
      plan_token: this.report.plan_token, main_question: this.question,
      // Unchanged, it is left out: other settings can be saved while Zotero is closed.
      ...(moved && this.collection() ? { zotero: this.zotero } : {}),
      source_roots: this.roots.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
      works,
      ...paperLists(this.papers, this.chosen, this.includeNew, saved),
      include_new: this.includeNew,
      ocr: {
        enabled: this.ocr.enabled === true, executable: text(this.ocr.executable), language: text(this.ocr.language),
        dpi: whole(this.ocr.dpi, 'Resolution', 600), timeout_seconds: whole(this.ocr.timeout_seconds, 'Time limit per page'),
      },
    };
  }

  private async persist(): Promise<void> {
    let done = false;
    await this.run(async () => { done = !!await this.save(this.request()); });
    if (!done) return;
    const count = this.papers.filter(row => this.chosen.has(text(row.key))).length;
    new Notice(this.collection() ? `Project saved: ${plural(count, 'paper')} chosen.` : 'Saved. Choose a Zotero collection to start reading papers.');
    this.close(); this.saved?.();
  }

  private async run(operation: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true; this.render();
    try { await operation(); }
    catch (error) { new Notice(redact(String(error)).slice(0, 500)); }
    finally { this.busy = false; if (!this.closed) this.render(); }
  }
}
