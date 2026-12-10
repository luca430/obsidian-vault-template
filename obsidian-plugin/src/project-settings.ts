import { App, Modal, Notice, Setting } from 'obsidian';
import { keepScroll } from './dom';
import { RecordValue, isRecord, redact } from './protocol';

const text = (value: unknown): string => typeof value === 'string' ? value : '';
const validCollectionKey = /^[A-Z0-9]{8}$/;
const workFields = [
  ['id', 'Work ID', 'A stable identifier such as draft-2026. Changing an ID registers a different work.'],
  ['title', 'Title', 'Name shown in the personal works registry.'],
  ['document_type', 'Document type', 'For example, manuscript, thesis, or report.'],
  ['status', 'Status', 'For example, draft or submitted.'],
  ['source_path', 'Source file', 'Path to the main LaTeX or PDF file, absolute or relative to the vault.'],
  ['bibliography_path', 'Bibliography file', 'Optional path to a bibliography, under an authorized source folder.'],
] as const;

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

  constructor(
    app: App, private report: RecordValue,
    private browse: (library: string) => Promise<RecordValue | undefined>,
    private save: (request: RecordValue) => Promise<RecordValue | undefined>,
  ) {
    super(app);
    this.zotero = isRecord(report.zotero) ? { ...report.zotero } : {};
    this.library = text(this.zotero.library);
    this.catalog = report;
    this.works = Array.isArray(report.works) ? report.works.filter(isRecord).map(work => ({ ...work })) : [];
    this.savedWorks = new Set(this.works);
    this.roots = Array.isArray(report.source_roots) ? report.source_roots.map(text).join('\n') : '';
  }

  onOpen(): void { this.render(); }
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
    const selected = validCollectionKey.test(key) ? key : '';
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
    })).addButton(button => button.setButtonText('Save personal works').setDisabled(this.busy).onClick(() => this.persist(false)))
      .addButton(button => button.setButtonText('Save project settings').setCta().setDisabled(this.busy).onClick(() => this.persist(true)));
  }

  private async persist(includeCollection: boolean): Promise<void> {
    if (includeCollection) {
      if (this.library !== this.zotero.library || !validCollectionKey.test(text(this.zotero.collection_key))) {
        new Notice('Choose a Zotero collection, or use Save personal works to save the registry on its own.');
        return;
      }
    }
    await this.run(async () => {
      const result = await this.save({
        plan_token: this.report.plan_token,
        ...(includeCollection ? { zotero: this.zotero } : {}),
        source_roots: this.roots.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
        works: this.works,
      });
      if (!result) return;
      this.report = { ...this.report, ...result };
      this.savedWorks = new Set(this.works);
      new Notice(includeCollection ? 'Research Vault project settings saved.' : 'Personal works saved.');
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
