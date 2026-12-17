import { App, Modal, Notice, Setting } from 'obsidian';
import { keepScroll } from './dom';
import { RecordValue, isRecord, redact } from './protocol';

const text = (value: unknown): string => typeof value === 'string' ? value : '';
const zoteroKey = /^[A-Z0-9]{8}$/;
const workFields = [
  ['id', 'Work ID', 'A stable identifier such as draft-2026. Changing an ID registers a different work.'],
  ['title', 'Title', 'Name shown in the personal works registry.'],
  ['document_type', 'Document type', 'For example, manuscript, thesis, or report.'],
  ['status', 'Status', 'For example, draft or submitted.'],
  ['source_path', 'Source file', 'Path to the main LaTeX or PDF file, absolute or relative to the vault.'],
  ['bibliography_path', 'Bibliography file', 'Optional path to a bibliography, under an authorized source folder.'],
  ['macros_path', 'LaTeX macros file', 'Optional preamble or macro file defining the commands of a LaTeX chapter registered on its own, so summaries use standard notation.'],
] as const;
// Long collections stay usable: items not analyzed in full come first, the filter finds the rest.
const shownLiterature = 50;
type Choice = 'full' | 'summary' | 'skip';
const keyList = (value: string): string[] => {
  const keys = value.split(/[\s,]+/).map(key => key.trim()).filter(Boolean);
  const invalid = keys.find(key => !zoteroKey.test(key));
  if (invalid) throw new Error(`${invalid} is not a Zotero item key. Enter 8-character keys such as ABCD1234, one per line.`);
  return keys;
};

export class ProjectSettingsModal extends Modal {
  private zotero: RecordValue;
  private works: RecordValue[];
  private roots: string;
  private library: string;
  private catalog: RecordValue;
  private busy = false;
  private closed = false;
  private savedWorks: Set<RecordValue>;
  // Works whose section the user collapsed; the others open, as new works should.
  private collapsed = new WeakSet<RecordValue>();
  // Summary-only choices: undefined when the report predates them, so a save leaves them alone.
  private originalSummary?: string[];
  private selected = new Set<string>();
  private otherKeys = '';
  // Skipped items; undefined when the report predates skipping, so a save leaves them alone.
  private originalSkip?: string[];
  private skipped = new Set<string>();
  private otherSkip = '';
  private literature: RecordValue[];
  private filter = '';
  private literatureStatus = '';
  // OCR settings as edited; undefined when the report predates them, so a save leaves them alone.
  private ocr?: RecordValue;
  // Whether every new summary waits for approval; undefined in older reports.
  private reviewSummaries?: boolean;

  constructor(
    app: App, private report: RecordValue,
    private browse: (library: string) => Promise<RecordValue | undefined>,
    private save: (request: RecordValue) => Promise<RecordValue | undefined>,
    private loadLiterature?: () => Promise<RecordValue | undefined>,
  ) {
    super(app);
    this.zotero = isRecord(report.zotero) ? { ...report.zotero } : {};
    this.library = text(this.zotero.library);
    this.catalog = report;
    this.works = Array.isArray(report.works) ? report.works.filter(isRecord).map(work => ({ ...work })) : [];
    this.savedWorks = new Set(this.works);
    this.roots = Array.isArray(report.source_roots) ? report.source_roots.map(text).join('\n') : '';
    this.literature = Array.isArray(report.literature) ? report.literature.filter(isRecord) : [];
    if (typeof report.review_summaries === 'boolean') this.reviewSummaries = report.review_summaries;
    if (isRecord(report.ocr)) this.ocr = { ...report.ocr, dpi: String(report.ocr.dpi ?? ''), timeout_seconds: String(report.ocr.timeout_seconds ?? '') };
    if (Array.isArray(report.summary_only)) {
      this.originalSummary = report.summary_only.map(text).filter(Boolean);
      const known = new Set(this.literature.map(row => text(row.key)));
      this.selected = new Set(this.originalSummary.filter(key => known.has(key)));
      this.otherKeys = this.originalSummary.filter(key => !known.has(key)).join('\n');
      if (Array.isArray(report.skip)) {
        this.originalSkip = report.skip.map(text).filter(Boolean);
        this.skipped = new Set(this.originalSkip.filter(key => known.has(key)));
        this.otherSkip = this.originalSkip.filter(key => !known.has(key)).join('\n');
      }
    }
  }

  onOpen(): void {
    this.render();
    // Opening never waits for Zotero; the collection's items replace the synced list once read.
    if (this.loadLiterature && this.originalSummary && zoteroKey.test(text(this.zotero.collection_key))) {
      const load = this.loadLiterature;
      this.literatureStatus = 'Reading the items of the Zotero collection…';
      void this.run(async () => {
        const report = await load();
        this.literatureStatus = '';
        if (report) this.useLiterature(report);
      });
    }
  }

  /** Shows a newly read list; choices for items outside it move to the key list, so none is lost. */
  private useLiterature(report: RecordValue): void {
    if (!Array.isArray(report.literature)) return;
    this.literature = report.literature.filter(isRecord);
    const known = new Set(this.literature.map(row => text(row.key)));
    const regroup = (chosen: Set<string>, otherText: string): string => {
      const other = otherText.split(/[\s,]+/).filter(Boolean);
      for (const key of [...chosen]) if (!known.has(key)) { chosen.delete(key); other.push(key); }
      for (const key of other) if (known.has(key)) chosen.add(key);
      return [...new Set(other.filter(key => !known.has(key)))].join('\n');
    };
    this.otherKeys = regroup(this.selected, this.otherKeys);
    this.otherSkip = regroup(this.skipped, this.otherSkip);
    // Skipping wins over summary-only, as it does in Python.
    for (const key of this.skipped) this.selected.delete(key);
    this.literatureStatus = report.literature_source === 'sync' && typeof report.literature_error === 'string'
      ? `Could not read the Zotero collection (${redact(report.literature_error)}). Showing the literature of the last sync.` : '';
  }
  onClose(): void { this.closed = true; this.contentEl.empty(); }

  private render(): void { keepScroll(this.contentEl, () => this.build()); }

  private build(): void {
    const el = this.contentEl; el.empty();
    const locked = this.report.collection_locked === true;
    el.createEl('h2', { text: 'Research Vault project setup' });
    el.createEl('h3', { text: 'Zotero collection' });
    if (this.report.collection_needs_repair === true) {
      el.createEl('p', { text: 'The current configuration differs from this vault’s saved collection. Select its original library, collection, and subcollection setting to restore access.' });
    }
    new Setting(el).setName('Library').setDesc(locked
      ? 'This initialized vault is tied to its Zotero library and collection. Use a separate vault for a different collection.'
      : 'Open Zotero with its local API enabled. Use users/0 for My Library, or groups/<id> for a group library.')
      .addText(input => input.setValue(this.library).setDisabled(locked || this.busy).onChange(value => { this.library = value.trim(); }))
      .addButton(button => button.setButtonText('Load collections').setDisabled(this.busy).onClick(async () => {
        await this.run(async () => {
          const report = await this.browse(this.library);
          if (report) this.catalog = report;
        });
      }));
    const choices = Array.isArray(this.catalog.collections) ? this.catalog.collections.filter(isRecord) : [];
    const key = text(this.zotero.collection_key);
    const selected = zoteroKey.test(key) ? key : '';
    const sameLibrary = this.catalog.collection_library === this.zotero.library;
    new Setting(el).setName('Collection').setDesc('Collections are shown with their parent folders and Zotero keys.')
      .addDropdown(input => {
        input.addOption('', 'Choose a collection');
        if (sameLibrary && selected && !choices.some(row => row.key === selected)) input.addOption(selected, selected);
        for (const row of choices) input.addOption(text(row.key), `${text(row.name)} (${text(row.key)})`);
        input.setValue(sameLibrary ? selected : '').setDisabled(locked || this.busy || !choices.length).onChange(value => {
          this.zotero.collection_key = value;
          this.zotero.library = this.catalog.collection_library;
          this.library = text(this.zotero.library);
        });
      });
    if (typeof this.catalog.collection_error === 'string') el.createEl('p', { text: redact(this.catalog.collection_error) });
    new Setting(el).setName('Include subcollections')
      .addToggle(input => input.setValue(this.zotero.include_subcollections === true).setDisabled(locked || this.busy)
        .onChange(value => { this.zotero.include_subcollections = value; }));
    if (this.reviewSummaries !== undefined) {
      el.createEl('h3', { text: 'Summaries' });
      new Setting(el).setName('Review every summary')
        .setDesc('Each new summary waits in Reviews → Summaries and enters its note, and from there concepts and links, only when you approve and apply it. When off, only summaries with quotes that could not be found on their cited pages wait. A summary already in a note is never replaced without your approval.')
        .addToggle(input => input.setValue(this.reviewSummaries === true).setDisabled(this.busy).onChange(value => { this.reviewSummaries = value; }));
    }
    if (this.originalSummary) this.buildProcessing(el);
    if (this.ocr) this.buildOcr(el, this.ocr);
    el.createEl('h3', { text: 'Personal works' });
    new Setting(el).setName('Authorized source folders').setDesc('One folder per line. Add the folders that contain originals, LaTeX includes, and bibliographies.')
      .addTextArea(input => input.setValue(this.roots).setDisabled(this.busy).onChange(value => { this.roots = value; }));
    for (const [index, work] of this.works.entries()) {
      const group = el.createEl('details');
      group.open = !this.collapsed.has(work);
      group.addEventListener('toggle', () => { if (group.open) this.collapsed.delete(work); else this.collapsed.add(work); });
      group.createEl('summary', { text: text(work.title) || `Work ${index + 1}` });
      for (const [field, label, description] of workFields) {
        new Setting(group).setName(label).setDesc(description).addText(input => input
          .setValue(text(work[field])).setDisabled(this.busy || (field === 'id' && this.savedWorks.has(work)))
          .onChange(value => { work[field] = value.trim(); }));
      }
      new Setting(group).setName('Source format').addDropdown(input => input.addOption('latex', 'LaTeX').addOption('pdf', 'PDF')
        .setValue(text(work.source_type)).setDisabled(this.busy).onChange(value => { work.source_type = value; }));
      new Setting(group).setName('Remove registration').setDesc('Stops future sync of this work and keeps existing notes and files.')
        .addButton(button => button.setButtonText('Remove work').setDisabled(this.busy).onClick(() => {
          this.works.splice(index, 1); this.render();
        }));
    }
    new Setting(el).addButton(button => button.setButtonText('Add work').setDisabled(this.busy).onClick(() => {
      this.works.push({ id: '', title: '', document_type: 'manuscript', status: 'draft', source_type: 'latex', source_path: '' });
      this.render();
    }));
    // Always in view, so choices in a long literature list are saved without scrolling.
    new Setting(el.createDiv({ cls: 'research-vault-modal-footer' }))
      .addButton(button => button.setButtonText('Save without collection').setDisabled(this.busy).onClick(() => this.persist(false)))
      .addButton(button => button.setButtonText('Save project settings').setCta().setDisabled(this.busy).onClick(() => this.persist(true)));
  }

  private buildProcessing(el: HTMLElement): void {
    el.createEl('h3', { text: 'Literature processing' });
    el.createEl('p', { text: 'Summary only is for books and long reviews: the item gets one quick overview of its opening pages, and no concept extraction or proposed links. Link it by hand from your own notes. The save buttons at the bottom save these choices. They apply at the next Summarize, which drafts a new summary only for the items you switched; each draft replaces the old summary only when you approve it.' });
    if (this.originalSkip) el.createEl('p', { text: 'Skip leaves an item out, as if it were not in the collection: it is not read and gets no note. An item that already has a note gets a removal review at the next Summarize; nothing is deleted unless you approve that.' });
    const tag = text(this.report.summary_only_tag);
    if (tag) el.createEl('p', { text: `Items tagged ${tag} in Zotero are always summary-only${this.originalSkip ? ' unless skipped' : ''}. Remove the tag in Zotero to analyze one in full.` });
    if (this.literatureStatus) el.createEl('p', { text: this.literatureStatus });
    if (this.literature.length) {
      new Setting(el).setName('Filter').setDesc('Search by title, author, year or key.')
        .addText(input => input.setPlaceholder('Filter literature').setValue(this.filter).onChange(value => {
          this.filter = value; this.buildLiterature(list);
        }));
      const list = el.createDiv();
      this.buildLiterature(list);
    } else {
      el.createEl('p', { text: 'No literature to choose from yet. Choose a Zotero collection and reopen this window, or enter parent item keys below.' });
    }
    new Setting(el).setName('Other summary-only keys').setDesc('One Zotero parent item key per line, for items not listed above, such as ones not synchronized yet.')
      .addTextArea(input => input.setValue(this.otherKeys).setDisabled(this.busy).onChange(value => { this.otherKeys = value; }));
    if (this.originalSkip) {
      new Setting(el).setName('Other skipped keys').setDesc('One Zotero parent item key per line, for items to skip that are not listed above.')
        .addTextArea(input => input.setValue(this.otherSkip).setDisabled(this.busy).onChange(value => { this.otherSkip = value; }));
    }
  }

  private buildOcr(el: HTMLElement, ocr: RecordValue): void {
    el.createEl('h3', { text: 'OCR for scanned pages' });
    el.createEl('p', { text: 'Reads pages without extractable text, such as scanned books, with Tesseract on this computer. Nothing is uploaded. Recognized text is marked unverified in the notes, and figures are not interpreted. Summaries already in notes are not redone automatically: use Re-summarize… on the items listed below to read them again with OCR.' });
    const check = isRecord(this.report.ocr_check) ? this.report.ocr_check : {};
    const languages = Array.isArray(check.languages) ? check.languages.map(text) : [];
    el.createEl('p', { text: typeof check.error === 'string'
      ? `Tesseract cannot be used: ${redact(check.error)}. Install it, or enter its path below.`
      : `Tesseract found at ${text(check.executable)}. Installed languages: ${languages.join(', ') || 'none'}.` });
    const documents = Array.isArray(this.report.ocr_documents) ? this.report.ocr_documents.filter(isRecord) : [];
    if (documents.length) {
      el.createEl('p', { text: 'Items whose last processing had pages without text, or OCR-read pages:' });
      const list = el.createEl('ul');
      for (const row of documents) {
        const missing = Number(row.missing_pages) || 0, recognized = Number(row.ocr_pages) || 0;
        const counts = [missing ? `${missing} ${missing === 1 ? 'page' : 'pages'} without text` : '', recognized ? `${recognized} read by OCR` : ''].filter(Boolean).join(', ');
        list.createEl('li', { text: `${text(row.title)} (${text(row.key)}): ${counts}` });
      }
    } else {
      el.createEl('p', { text: 'No processed item has pages without text.' });
    }
    new Setting(el).setName('Use OCR').setDesc('OCR runs only on pages without enough native text. A long scanned book can take many minutes on its first sync; the result is cached.')
      .addToggle(input => input.setValue(ocr.enabled === true).setDisabled(this.busy).onChange(value => { ocr.enabled = value; }));
    new Setting(el).setName('Languages').setDesc(`Tesseract language codes; join several with +, such as eng+ita.${languages.length ? ` Installed: ${languages.join(', ')}.` : ''}`)
      .addText(input => input.setValue(text(ocr.language)).setDisabled(this.busy).onChange(value => { ocr.language = value.trim(); }));
    new Setting(el).setName('Tesseract executable').setDesc('A command on PATH or a path to the executable, without arguments.')
      .addText(input => input.setValue(text(ocr.executable)).setDisabled(this.busy).onChange(value => { ocr.executable = value.trim(); }));
    new Setting(el).setName('Resolution (DPI)').setDesc('Up to 600. Higher can read small print better and takes longer.')
      .addText(input => input.setValue(text(ocr.dpi)).setDisabled(this.busy).onChange(value => { ocr.dpi = value.trim(); }));
    new Setting(el).setName('Time limit per page (seconds)')
      .addText(input => input.setValue(text(ocr.timeout_seconds)).setDisabled(this.busy).onChange(value => { ocr.timeout_seconds = value.trim(); }));
  }

  private ocrRequest(): RecordValue | undefined {
    if (!this.ocr) return undefined;
    const number = (value: unknown, label: string, max?: number): number => {
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed <= 0 || (max !== undefined && parsed > max)) {
        throw new Error(`${label} must be a whole number above 0${max !== undefined ? ` and at most ${max}` : ''}.`);
      }
      return parsed;
    };
    return {
      enabled: this.ocr.enabled === true,
      executable: text(this.ocr.executable),
      language: text(this.ocr.language),
      dpi: number(this.ocr.dpi, 'Resolution', 600),
      timeout_seconds: number(this.ocr.timeout_seconds, 'Time limit per page'),
    };
  }

  /** Rebuilds only the list, so typing in the filter keeps its focus. */
  private buildLiterature(list: HTMLElement): void {
    list.empty();
    const query = this.filter.trim().toLocaleLowerCase();
    const choice = (row: RecordValue): Choice => this.skipped.has(text(row.key)) ? 'skip'
      : row.tagged === true || this.selected.has(text(row.key)) ? 'summary' : 'full';
    const matches = this.literature.filter(row => !query
      || [row.title, row.byline, row.key].map(text).join(' ').toLocaleLowerCase().includes(query));
    const shown = [...matches.filter(row => choice(row) !== 'full'), ...matches.filter(row => choice(row) === 'full')].slice(0, shownLiterature);
    for (const row of shown) {
      const key = text(row.key), tagged = row.tagged === true;
      const current = row.processed_as === 'summary_only' ? 'currently summary-only'
        : row.processed_as === 'full' ? 'currently analyzed in full' : 'not processed yet';
      const description = [text(row.byline), key, tagged ? 'tagged in Zotero' : '', current].filter(Boolean).join(' · ');
      new Setting(list).setName(text(row.title) || key).setDesc(description)
        .addDropdown(input => {
          if (!tagged) input.addOption('full', 'Analyze in full');
          input.addOption('summary', tagged ? 'Summary only (tagged)' : 'Summary only');
          if (this.originalSkip) input.addOption('skip', 'Skip');
          input.setValue(choice(row)).setDisabled(this.busy || (tagged && !this.originalSkip)).onChange(value => {
            this.selected.delete(key); this.skipped.delete(key);
            if (value === 'summary' && !tagged) this.selected.add(key);
            if (value === 'skip') this.skipped.add(key);
          });
        });
    }
    if (!matches.length) list.createEl('p', { text: 'No literature matches the filter.' });
    else if (matches.length > shown.length) list.createEl('p', { text: `Showing ${shown.length} of ${matches.length} items. Type in the filter to find others.` });
  }

  /** Keeps the saved order, so an unchanged selection does not rewrite config.yaml. */
  private summaryOnly(): string[] | undefined {
    if (!this.originalSummary) return undefined;
    const wanted = new Set([...this.selected, ...keyList(this.otherKeys)]);
    return [...new Set([...this.originalSummary.filter(key => wanted.has(key)), ...wanted])];
  }

  private skipList(): string[] | undefined {
    if (!this.originalSkip) return undefined;
    const wanted = new Set([...this.skipped, ...keyList(this.otherSkip)]);
    return [...new Set([...this.originalSkip.filter(key => wanted.has(key)), ...wanted])];
  }

  private async persist(includeCollection: boolean): Promise<void> {
    if (includeCollection) {
      if (this.library !== this.zotero.library || !zoteroKey.test(text(this.zotero.collection_key))) {
        new Notice('Choose a Zotero collection, or use Save without collection to save the other settings.');
        return;
      }
    }
    await this.run(async () => {
      const summaryOnly = this.summaryOnly();
      const skip = this.skipList();
      const ocr = this.ocrRequest();
      // Newly skipped items that already have a note get a removal review; confirm that first.
      const processed = (skip ?? []).filter(key => !this.originalSkip?.includes(key))
        .map(key => this.literature.find(row => text(row.key) === key))
        .filter((row): row is RecordValue => row !== undefined && (row.processed_as === 'full' || row.processed_as === 'summary_only'));
      if (processed.length && !await new SkipConfirmModal(this.app, processed).ask()) {
        new Notice('Nothing was saved.');
        return;
      }
      const request: RecordValue = {
        plan_token: this.report.plan_token,
        ...(includeCollection ? { zotero: this.zotero } : {}),
        source_roots: this.roots.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
        works: this.works,
        ...(summaryOnly ? { summary_only: summaryOnly } : {}),
        ...(skip ? { skip } : {}),
        ...(ocr ? { ocr } : {}),
        ...(this.reviewSummaries !== undefined ? { review_summaries: this.reviewSummaries } : {}),
      };
      let result = await this.save(request);
      // Python writes nothing until analyzed papers switching to summary-only are confirmed.
      if (result && Array.isArray(result.confirm_summary_only)) {
        const papers = result.confirm_summary_only.filter(isRecord);
        if (!await new SummaryOnlyConfirmModal(this.app, papers).ask()) {
          new Notice('Nothing was saved.');
          return;
        }
        result = await this.save({ ...request, confirm_summary_only: papers.map(paper => text(paper.key)) });
      }
      if (!result || result.saved === false) return;
      this.report = { ...this.report, ...result };
      this.savedWorks = new Set(this.works);
      if (summaryOnly) this.originalSummary = summaryOnly;
      if (skip) this.originalSkip = skip;
      new Notice(includeCollection ? 'Research Vault project settings saved.' : 'Saved. The Zotero collection was not changed.');
      if (includeCollection) this.close();
    });
  }

  private async run(operation: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true; this.render();
    try { await operation(); }
    catch (error) { new Notice(redact(String(error)).slice(0, 500)); }
    finally { this.busy = false; if (!this.closed) this.render(); }
  }
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** Lists exactly what switching analyzed papers changes, and resolves true only on confirmation. */
export class SummaryOnlyConfirmModal extends Modal {
  private answer?: (confirmed: boolean) => void;
  constructor(app: App, private papers: RecordValue[]) { super(app); }

  ask(): Promise<boolean> {
    return new Promise(resolve => { this.answer = resolve; this.open(); });
  }

  onOpen(): void {
    const el = this.contentEl;
    el.createEl('h2', { text: `Switch ${plural(this.papers.length, 'analyzed paper', 'analyzed papers')} to summary-only?` });
    el.createEl('p', { text: 'These papers were already analyzed in full. At the next Summarize, each one gets a short overview of its opening pages as a draft for your review. Once you approve and apply it, the paper:' });
    const effects = el.createEl('ul');
    for (const effect of [
      'has the overview in place of its detailed summary, including any edits you made to it;',
      'leaves the concept graph: it gets no new link proposals, and its existing links are no longer re-checked;',
      'stops contributing concepts to the index used to match new literature. Concept notes already in the vault stay.',
    ]) effects.createEl('li', { text: effect });
    el.createEl('p', { text: 'No link is deleted. Links from your notes, approved relationships in its note and reviews awaiting your decision stay as they are. Switching back later analyzes the paper in full again.' });
    for (const paper of this.papers) {
      el.createEl('h3', { text: `${text(paper.title)} (${text(paper.key)})` });
      const incoming = Array.isArray(paper.incoming) ? paper.incoming.map(text) : [];
      const concepts = Array.isArray(paper.concepts) ? paper.concepts.map(text).filter(Boolean) : [];
      const names = (items: string[]) => items.slice(0, 5).join(', ') + (items.length > 5 ? `, and ${items.length - 5} more` : '');
      const facts = el.createEl('ul');
      facts.createEl('li', { text: incoming.length ? `${plural(incoming.length, 'note links', 'notes link')} to it: ${names(incoming)}` : 'No other note links to it.' });
      facts.createEl('li', { text: `${plural(Number(paper.approved_links) || 0, 'approved relationship', 'approved relationships')} in its note.` });
      facts.createEl('li', { text: `${plural(Number(paper.pending_links) || 0, 'link review', 'link reviews')} awaiting your decision.` });
      facts.createEl('li', { text: concepts.length ? `Concepts found only in this paper: ${names(concepts)}.` : 'No concept was found only in this paper.' });
    }
    new Setting(el.createDiv({ cls: 'research-vault-modal-footer' }))
      .addButton(button => button.setButtonText('Cancel').onClick(() => this.close()))
      .addButton(button => button.setButtonText('Switch to summary-only').setWarning().onClick(() => {
        this.finish(true); this.close();
      }));
  }

  onClose(): void { this.contentEl.empty(); this.finish(false); }

  private finish(confirmed: boolean): void { this.answer?.(confirmed); this.answer = undefined; }
}

/** Lists the papers with notes that skipping takes out of the vault's sync; true only on confirmation. */
export class SkipConfirmModal extends Modal {
  private answer?: (confirmed: boolean) => void;
  constructor(app: App, private papers: RecordValue[]) { super(app); }

  ask(): Promise<boolean> {
    return new Promise(resolve => { this.answer = resolve; this.open(); });
  }

  onOpen(): void {
    const el = this.contentEl;
    el.createEl('h2', { text: `Skip ${plural(this.papers.length, 'paper that has a note', 'papers that have notes')}?` });
    el.createEl('p', { text: 'At the next Summarize each one is treated as removed from the collection: its note is no longer updated, and a removal review asks you whether to keep, flag or delete it. Nothing is deleted unless you approve that. If you stop skipping a paper before deciding, its removal no longer applies.' });
    const list = el.createEl('ul');
    for (const paper of this.papers) list.createEl('li', { text: `${text(paper.title)} (${text(paper.key)})` });
    new Setting(el.createDiv({ cls: 'research-vault-modal-footer' }))
      .addButton(button => button.setButtonText('Cancel').onClick(() => this.close()))
      .addButton(button => button.setButtonText('Skip').setWarning().onClick(() => {
        this.finish(true); this.close();
      }));
  }

  onClose(): void { this.contentEl.empty(); this.finish(false); }

  private finish(confirmed: boolean): void { this.answer?.(confirmed); this.answer = undefined; }
}
