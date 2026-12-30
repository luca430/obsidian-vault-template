import { App, Modal, Notice, Setting, SuggestModal } from 'obsidian';
import { keepScroll } from './dom';
import { DocumentNotice, RecordValue, isRecord, redact } from './protocol';

const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

export class ConfirmModal extends Modal {
  constructor(app: App, private title: string, private message: string, private label: string, private proceed: () => void) { super(app); }
  onOpen(): void {
    this.contentEl.createEl('h2', { text: this.title });
    this.contentEl.createEl('p', { text: this.message });
    new Setting(this.contentEl.createDiv({ cls: 'research-vault-modal-footer' }))
      .addButton(button => button.setButtonText('Cancel').onClick(() => this.close()))
      .addButton(button => button.setButtonText(this.label).setCta().onClick(() => { this.close(); this.proceed(); }));
  }
  onClose(): void { this.contentEl.empty(); }
}

/** What the next Update would read; nothing was asked of any agent. */
export class PreviewModal extends Modal {
  constructor(app: App, private report: RecordValue, private update: () => void) { super(app); }
  onOpen(): void {
    const el = this.contentEl;
    const rows = Array.isArray(this.report.to_read) ? this.report.to_read.filter(isRecord) : [];
    const failed = isRecord(this.report.unreadable) ? Object.entries(this.report.unreadable) : [];
    el.createEl('h2', { text: 'Next update' });
    el.createEl('p', { text: rows.length ? `It reads ${rows.length} of ${String(this.report.documents)} documents:` : 'Every chosen document is already read. An Update would only look for connections still missing.' });
    const list = el.createEl('ul');
    for (const row of rows) list.createEl('li', { text: `${String(row.label)}: ${String(row.title)} (${String(row.reason)})` });
    if (failed.length) {
      el.createEl('p', { text: 'These cannot be read:' });
      const errors = el.createEl('ul');
      for (const [id, error] of failed) errors.createEl('li', { text: `${id}: ${redact(String(error))}` });
    }
    new Setting(el.createDiv({ cls: 'research-vault-modal-footer' }))
      .addButton(button => button.setButtonText('Close').onClick(() => this.close()))
      .addButton(button => button.setButtonText('Update now').setCta().onClick(() => { this.close(); this.update(); }));
  }
  onClose(): void { this.contentEl.empty(); }
}

/** Documents already read or attempted; those whose source changed come first. */
export class DocumentPicker extends SuggestModal<DocumentNotice> {
  constructor(app: App, private documents: DocumentNotice[], private changed: Set<string>, private choose: (document: DocumentNotice) => void) {
    super(app); this.setPlaceholder('Choose a paper or work to read again');
  }
  getSuggestions(query: string): DocumentNotice[] {
    const wanted = query.toLowerCase();
    return this.documents.filter(row => `${row.label} ${row.title}`.toLowerCase().includes(wanted))
      .sort((a, b) => Number(this.changed.has(b.id)) - Number(this.changed.has(a.id)) || a.label.localeCompare(b.label));
  }
  renderSuggestion(row: DocumentNotice, el: HTMLElement): void {
    el.createEl('div', { text: row.label });
    el.createEl('small', { text: `${row.title}${this.changed.has(row.id) ? ' · source changed' : ''}` });
  }
  onChooseSuggestion(row: DocumentNotice): void { this.choose(row); }
}

/** Lists what starting over removes as soon as it opens; deletes only that plan, on confirmation. */
export class StartOverModal extends Modal {
  private keepCache = true;
  // One plan per cache choice; null when Python could not prepare it.
  private plans = new Map<boolean, RecordValue | null>();
  private closed = false;
  constructor(app: App, private plan: (keepCache: boolean) => Promise<RecordValue | undefined>,
    private proceed: (plan: RecordValue, keepCache: boolean) => void) { super(app); }
  onOpen(): void { void this.load(); }
  onClose(): void { this.closed = true; this.contentEl.empty(); }

  private async load(): Promise<void> {
    const keepCache = this.keepCache;
    this.render();
    if (this.plans.has(keepCache)) return;
    let plan: RecordValue | undefined;
    try { plan = await this.plan(keepCache); } catch { plan = undefined; }
    this.plans.set(keepCache, plan ?? null);
    if (!this.closed) this.render();
  }

  private render(): void { keepScroll(this.contentEl, () => this.build()); }

  private build(): void {
    const el = this.contentEl; el.empty();
    const keepCache = this.keepCache, plan = this.plans.get(keepCache);
    el.createEl('h2', { text: 'Start over' });
    el.createEl('p', { text: 'Removes the notes the tool generated, all reviews and its memory, after a verified backup. Your own notes, rumors, central questions, settings, manuscripts and Zotero stay.' });
    new Setting(el).setName('Keep the answers of the agents')
      .setDesc('Unchanged work is reused instead of paid for again.')
      .addToggle(toggle => toggle.setValue(keepCache).setDisabled(plan === undefined).onChange(value => {
        this.keepCache = value; void this.load();
      }));
    if (plan === undefined) el.createEl('p', { text: 'Checking what would be removed…' });
    else if (plan === null) el.createEl('p', { text: 'Could not list what would be removed. See the Research sidebar for the reason.' });
    else this.details(el, plan);
    new Setting(el.createDiv({ cls: 'research-vault-modal-footer' }))
      .addButton(button => button.setButtonText('Cancel').onClick(() => this.close()))
      .addButton(button => button.setButtonText('Delete and start over').setWarning().setDisabled(!plan).onClick(() => {
        if (!plan) return;
        this.close(); this.proceed(plan, keepCache);
      }));
  }

  private details(el: HTMLElement, plan: RecordValue): void {
    const notes = strings(plan.generated_notes), additions = strings(plan.notes_with_your_additions), linked = strings(plan.personal_notes_with_links);
    el.createEl('p', { text: `${String(plan.files)} files will be deleted: ${notes.length} generated notes and ${String(plan.pipeline_files)} internal files.` });
    const files = (title: string, text: string, names: string[]) => {
      if (!names.length) return;
      el.createEl('h3', { text: title });
      if (text) el.createEl('p', { text });
      el.createEl('pre', { text: redact(names.join('\n')), cls: 'research-vault-diagnostic' });
    };
    files('Generated notes you added to', 'Your additions are deleted with them; they remain in the backup.', additions);
    files('Your notes with approved links', 'The links stay and may point to notes that no longer exist.', linked);
    files('Generated notes to delete', '', notes);
  }
}

const forbidden = /[<>:"/\\|?*[\]#^\u0000-\u001f]/g;
/** A name that every filesystem and an Obsidian link accept. */
export function noteName(title: string): string {
  return title.normalize('NFC').replace(forbidden, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|[ .]+$/g, '').slice(0, 120).trim();
}
const line = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** A rumor, as the user calls it: a note with the status `lead`. */
export interface Lead { name: string; why: string; found: string; question: string }
export function leadNote(lead: Lead): string {
  return ['---', 'kind: concept', 'status: lead',
    ...(lead.question ? [`investigations: ${JSON.stringify([`[[${lead.question.replace(/\.md$/, '')}]]`])}`] : []),
    '---', `# ${line(lead.name)}`, '',
    ...(lead.why.trim() ? [`**Why it matters:** ${line(lead.why)}`, ''] : []),
    ...(lead.found.trim() ? [`**Found in:** ${line(lead.found)}`, ''] : [])].join('\n');
}

export class LeadModal extends Modal {
  constructor(app: App, private questions: { path: string; title: string }[], private found: string, private create: (lead: Lead) => void) { super(app); }
  onOpen(): void {
    const el = this.contentEl, lead: Lead = { name: '', why: '', found: this.found, question: '' };
    el.createEl('h2', { text: 'New rumor' });
    el.createEl('p', { text: 'A topic you met and want to explore later. It becomes a full concept when your documents say enough about it.' });
    new Setting(el).setName('Topic').addText(input => input.setPlaceholder('For example, large deviations').onChange(value => { lead.name = value; }));
    new Setting(el).setName('Where you found it').setDesc('Optional. A note link, a paper or a conversation.').addText(input => input.setValue(lead.found).onChange(value => { lead.found = value; }));
    new Setting(el).setName('Why it may matter').setDesc('Optional.').addTextArea(input => input.onChange(value => { lead.why = value; }));
    if (this.questions.length) {
      new Setting(el).setName('Central question').addDropdown(input => {
        input.addOption('', 'None');
        for (const question of this.questions) input.addOption(question.path, question.title);
        input.onChange(value => { lead.question = value; });
      });
    }
    new Setting(el.createDiv({ cls: 'research-vault-modal-footer' }))
      .addButton(button => button.setButtonText('Cancel').onClick(() => this.close()))
      .addButton(button => button.setButtonText('Add rumor').setCta().onClick(() => {
        if (!noteName(lead.name)) { new Notice('Give the rumor a topic.'); return; }
        this.close(); this.create(lead);
      }));
  }
  onClose(): void { this.contentEl.empty(); }
}

export class QuestionModal extends Modal {
  constructor(app: App, private create: (question: string, about: string) => void) { super(app); }
  onOpen(): void {
    const el = this.contentEl; let question = '', about = '';
    el.createEl('h2', { text: 'New central question' });
    el.createEl('p', { text: 'Three to six questions describe a project well. Each gives its papers and concepts a color, and agents suggest which question a new paper belongs to.' });
    new Setting(el).setName('Question').addText(input => input.onChange(value => { question = value; }));
    new Setting(el).setName('What it is about').setDesc('Optional. A few sentences help the agents recognize what belongs to it.').addTextArea(input => input.onChange(value => { about = value; }));
    new Setting(el.createDiv({ cls: 'research-vault-modal-footer' }))
      .addButton(button => button.setButtonText('Cancel').onClick(() => this.close()))
      .addButton(button => button.setButtonText('Add question').setCta().onClick(() => {
        if (!noteName(question)) { new Notice('Write the question.'); return; }
        this.close(); this.create(question, about);
      }));
  }
  onClose(): void { this.contentEl.empty(); }
}
