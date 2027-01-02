import { App, Modal, Notice, Setting } from 'obsidian';
import { keepScroll } from '../dom';
import { Entry, Log, RELATIONS, plainText } from './model';

/** One link as Python writes it; without a target it points to the new concept of the request. */
export interface NewLink { source: string; target?: string; relation: string; idea?: string; target_idea?: string; explanation?: string }
export interface LinkRequest { links: NewLink[]; concept?: { name: string; why: string; field: string; topic: string } }

// In these notes a link stands inside one of the ideas, as the links of the agents do.
const inIdea = (entry: Entry): boolean => entry.kind === 'literature' || entry.kind === 'manuscript';
const short = (text: string): string => { const plain = plainText(text); return plain.length > 110 ? `${plain.slice(0, 109)}…` : plain; };

/** How two entries are connected, in the words of the user. */
export class LinkModal extends Modal {
  private shared: boolean;
  private relation = 'applies';
  private ideas = new Map<string, string>();
  private why = '';
  // An existing concept, or the name and place of a new one.
  private concept = '';
  private fresh: { name: string; field: string; topic: string };
  private saving = false;

  constructor(app: App, private log: Log, private from: Entry, private to: Entry, private save: (request: LinkRequest) => Promise<boolean>) {
    super(app);
    // Ideas point to concepts, never the other way round.
    if (from.kind === 'concept' && to.kind !== 'concept') [this.from, this.to] = [to, from];
    this.shared = this.canShare();
    this.fresh = { name: '', field: from.field && from.field === to.field ? from.field : '', topic: from.topics.find(topic => to.topics.includes(topic)) ?? '' };
  }
  onOpen(): void { this.render(); }
  onClose(): void { this.contentEl.empty(); }

  private canShare(): boolean { return this.from.kind !== 'concept' && this.to.kind !== 'concept'; }
  private render(): void { keepScroll(this.contentEl, () => this.build()); }

  private build(): void {
    const el = this.contentEl, { from, to } = this; el.empty();
    el.createEl('h2', { text: 'Link two entries' });
    el.createEl('p', { text: `${from.label} and ${to.label}` });
    if (this.canShare()) new Setting(el).setName('Connection').addDropdown(input => {
      input.addOption('shared', 'They share a concept').addOption('direct', 'One relates to the other')
        .setValue(this.shared ? 'shared' : 'direct').onChange(value => { this.shared = value === 'shared'; this.render(); });
    });
    if (this.shared) this.buildShared(el); else this.buildDirect(el);
    new Setting(el.createDiv({ cls: 'research-vault-modal-footer' }))
      .addButton(button => button.setButtonText('Cancel').onClick(() => this.close()))
      .addButton(button => button.setButtonText(this.saving ? 'Adding…' : 'Add link').setCta().setDisabled(this.saving).onClick(() => { void this.submit(); }));
  }

  private buildShared(el: HTMLElement): void {
    const notes = (kind: Entry['kind']) => [...this.log.entries.values()].filter(entry => entry.kind === kind).sort((a, b) => a.title.localeCompare(b.title));
    new Setting(el).setName('Concept').addDropdown(input => {
      input.addOption('', 'New concept…');
      for (const entry of notes('concept')) input.addOption(entry.path, entry.title);
      input.setValue(this.concept).onChange(value => { this.concept = value; this.render(); });
    });
    if (!this.concept) {
      new Setting(el).setName('Name').setDesc('It starts as a rumor. The next update drafts it from the ideas you choose here.')
        .addText(input => input.setPlaceholder('For example, large deviations').setValue(this.fresh.name).onChange(value => { this.fresh.name = value; }));
      for (const [kind, name] of [['field', 'Field'], ['topic', 'Topic']] as const) {
        if (!notes(kind).length) continue;
        new Setting(el).setName(name).addDropdown(input => {
          input.addOption('', 'None');
          for (const entry of notes(kind)) input.addOption(entry.path, entry.title);
          input.setValue(this.fresh[kind]).onChange(value => { this.fresh[kind] = value; });
        });
      }
    }
    for (const entry of [this.from, this.to]) if (inIdea(entry)) this.idea(el, entry, `Idea of ${entry.label} that involves it`, 'Choose an idea…');
    this.reason(el);
  }

  private buildDirect(el: HTMLElement): void {
    const { from, to } = this;
    const row = new Setting(el).setName('Relationship').setDesc(`${from.label} … ${to.label}`).addDropdown(input => {
      for (const relation of Object.keys(RELATIONS)) input.addOption(relation, relation);
      input.setValue(this.relation).onChange(value => { this.relation = value; });
    });
    if ((from.kind === 'concept') === (to.kind === 'concept')) row.addButton(button => button.setButtonText('Swap the two').onClick(() => {
      [this.from, this.to] = [to, from]; this.render();
    }));
    if (inIdea(from)) this.idea(el, from, `Idea of ${from.label} that carries the link`, 'Choose an idea…');
    if (inIdea(to)) this.idea(el, to, `Idea of ${to.label} it points to`, 'The whole note');
    // Between two documents the ideas say it; only the other notes have a line for a reason.
    if (!inIdea(from) || to.kind === 'concept') this.reason(el);
  }

  private idea(el: HTMLElement, entry: Entry, name: string, none: string): void {
    new Setting(el).setName(name).addDropdown(input => {
      input.addOption('', none);
      for (const [block, text] of Object.entries(entry.facts)) input.addOption(block, short(text));
      input.setValue(this.ideas.get(entry.path) ?? '').onChange(value => { this.ideas.set(entry.path, value); });
    });
  }

  private reason(el: HTMLElement): void {
    new Setting(el).setName('Why').setDesc('Optional. One sentence.').addTextArea(input => input.setValue(this.why).onChange(value => { this.why = value; }));
  }

  /** What to write, or what is still missing. */
  private request(): LinkRequest | string {
    const { from, to } = this, explanation = this.why.trim();
    const link = (source: Entry, relation: string, target?: Entry): NewLink => ({
      source: source.path, relation, ...(target ? { target: target.path } : {}), ...(explanation ? { explanation } : {}),
      ...(inIdea(source) ? { idea: this.ideas.get(source.path) } : {}), ...(target && inIdea(target) && this.ideas.get(target.path) ? { target_idea: this.ideas.get(target.path) } : {}),
    });
    const missing = (this.shared ? [from, to] : [from]).find(entry => inIdea(entry) && !this.ideas.get(entry.path));
    if (this.shared && !this.concept && !this.fresh.name.trim()) return 'Give the concept a name.';
    if (missing) return `Choose an idea of ${missing.label}.`;
    if (!this.shared) return { links: [link(from, this.relation, to)] };
    const concept = this.log.entries.get(this.concept);
    const links = [from, to].map(entry => link(entry, 'applies', concept));
    return concept ? { links } : { links, concept: { ...this.fresh, name: this.fresh.name.trim(), why: explanation } };
  }

  private async submit(): Promise<void> {
    const request = this.request();
    if (typeof request === 'string') { new Notice(request); return; }
    this.saving = true; this.render();
    // The window stays open when nothing was written, so that no choice is lost.
    const done = await this.save(request);
    this.saving = false;
    if (done) this.close(); else this.render();
  }
}
