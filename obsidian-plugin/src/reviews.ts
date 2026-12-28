import { ItemView, Notice, Setting, WorkspaceLeaf } from 'obsidian';
import { keepScroll, markdown } from './dom';
import { RecordValue, isRecord, redact } from './protocol';

export const REVIEW_VIEW = 'research-vault-reviews';
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const records = (value: unknown): RecordValue[] => Array.isArray(value) ? value.filter(isRecord) : [];
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

export interface ReviewHost {
  busy(): boolean;
  load(): Promise<RecordValue | undefined>;
  /** Saves decisions through Python, which returns the reviews still pending. */
  decide(decisions: RecordValue[]): Promise<RecordValue | undefined>;
  openNote(path: string): void;
  confirm(title: string, message: string, label: string, proceed: () => void): void;
}

/** What the user keeps of one review. Starts as everything the review offers. */
export interface Draft {
  title: string;
  gist: string;
  // Ideas of a paper, or statements of a concept.
  items: Set<string>;
  texts: Map<string, string>;
  links: Set<string>;
  related: Set<string>;
  questions: Set<string>;
  // Central questions; the first is the main one and gives the entry its color.
  investigations: string[];
  topics: string;
}

const statements = (review: RecordValue): RecordValue[] => records(review.sections).flatMap(section => records(section.statements));
const linksOf = (review: RecordValue): RecordValue[] => records(review.kind === 'concept' ? review.uses : review.links);

export function draftOf(review: RecordValue): Draft {
  const items = review.kind === 'concept' ? statements(review) : records(review.ideas);
  return {
    title: text(review.title), gist: text(review.gist),
    items: new Set(items.map(item => text(item.id))), texts: new Map(),
    links: new Set(linksOf(review).map(link => text(link.id))),
    related: new Set(records(review.related).map(link => text(link.id))),
    questions: new Set(strings(review.questions)),
    investigations: records(review.central_questions).filter(q => q.suggested === true).map(q => text(q.note)),
    topics: strings(review.topics).join(', '),
  };
}

/** Untick a link; an idea shown only because of its links goes with the last of them. */
export function dropLink(review: RecordValue, draft: Draft, id: string): void {
  draft.links.delete(id);
  const links = records(review.links), idea = links.find(link => link.id === id)?.idea;
  const row = records(review.ideas).find(item => item.id === idea);
  if (row && row.core !== true && !links.some(link => link.idea === idea && draft.links.has(text(link.id)))) draft.items.delete(text(idea));
}

export function decisionOf(review: RecordValue, draft: Draft): RecordValue {
  const kept = (rows: RecordValue[], set: Set<string>) => rows.map(row => text(row.id)).filter(id => set.has(id));
  const decision: RecordValue = { id: review.id, decision: 'approved' };
  if (review.kind === 'links') return { ...decision, links: kept(records(review.links), draft.links) };
  const edited = (rows: RecordValue[]) => Object.fromEntries(rows.map(row => [text(row.id), draft.texts.get(text(row.id))] as const)
    .filter((row): row is [string, string] => row[1] !== undefined && draft.items.has(row[0])));
  if (review.kind === 'concept') {
    return {
      ...decision, ...(review.mode === 'new' ? { title: draft.title } : {}),
      statements: kept(statements(review), draft.items), statement_texts: edited(statements(review)),
      links: kept(records(review.uses), draft.links), related: kept(records(review.related), draft.related),
    };
  }
  return {
    ...decision, gist: draft.gist,
    ideas: kept(records(review.ideas), draft.items), idea_texts: edited(records(review.ideas)),
    links: records(review.links).filter(link => draft.links.has(text(link.id)) && draft.items.has(text(link.idea))).map(link => text(link.id)),
    questions: strings(review.questions).filter(question => draft.questions.has(question)),
    central_questions: draft.investigations,
    topics: draft.topics.split(',').map(topic => topic.trim()).filter(Boolean),
  };
}

const groups = [
  ['paper', 'Papers and works', 'Each becomes a note with the ideas and links you keep.'],
  ['links', 'New links', 'Found later between notes you already have.'],
  ['concept', 'Concepts', 'Notions used by several works, or leads you asked about.'],
] as const;

export class ReviewsView extends ItemView {
  private reviews?: RecordValue[];
  private drafts = new Map<string, Draft>();
  private editing = new Set<string>();
  private open?: string;
  private message = '';
  constructor(leaf: WorkspaceLeaf, private host: ReviewHost) { super(leaf); }
  getViewType(): string { return REVIEW_VIEW; }
  getDisplayText(): string { return 'Research reviews'; }
  getIcon(): string { return 'list-checks'; }
  async onOpen(): Promise<void> { this.render(); }

  async reload(): Promise<void> {
    if (this.host.busy()) { this.message = 'Another Research Vault command is running. Reload when it has finished.'; this.render(); return; }
    this.message = 'Loading…'; this.render();
    const report = await this.host.load();
    this.message = report ? '' : 'The reviews could not be loaded. See the Research sidebar.';
    if (report) this.show(report);
    this.render();
  }

  /** Shows the pending reviews; edits of those still pending are kept. */
  show(report: RecordValue): void {
    this.reviews = records(report.reviews);
    const ids = new Set(this.reviews.map(review => text(review.id)));
    for (const id of [...this.drafts.keys()]) if (!ids.has(id)) this.drafts.delete(id);
    if (!this.open || !ids.has(this.open)) this.open = this.reviews.length ? text(this.reviews[0].id) : undefined;
    this.render();
  }

  private draft(review: RecordValue): Draft {
    const id = text(review.id);
    let draft = this.drafts.get(id);
    if (!draft) this.drafts.set(id, draft = draftOf(review));
    return draft;
  }

  private async decide(decisions: RecordValue[]): Promise<void> {
    if (this.host.busy()) { new Notice('Wait for the running command to finish.'); return; }
    this.message = 'Saving…'; this.render();
    let result: RecordValue | undefined;
    try { result = await this.host.decide(decisions); }
    catch (error) { new Notice(redact(String(error)).slice(0, 500)); }
    this.message = result ? '' : 'Nothing was saved. See the Research sidebar for the reason; your choices are still here.';
    if (result) this.show(result); else this.render();
  }

  private render(): void { keepScroll(this.contentEl, () => this.build()); }

  private build(): void {
    const el = this.contentEl; el.empty(); el.addClass('research-vault-view');
    el.createEl('h2', { text: 'Reviews' });
    const top = new Setting(el).setDesc(this.reviews ? (this.reviews.length ? `${plural(this.reviews.length, 'review')} waiting. Untick what you do not want; click a text to edit it.` : 'Nothing to review. New drafts appear here after an Update.') : 'Load the drafts waiting for your decision.');
    top.addButton(button => button.setButtonText(this.reviews ? 'Reload' : 'Load reviews').onClick(() => { void this.reload(); }));
    if (this.message) el.createEl('p', { text: this.message, cls: 'research-vault-warning' });
    for (const [kind, title, description] of groups) {
      const rows = (this.reviews ?? []).filter(review => review.kind === kind);
      if (!rows.length) continue;
      const heading = new Setting(el).setName(`${title} (${rows.length})`).setDesc(description);
      const ready = rows.filter(review => !strings(review.waiting_for).length);
      if (ready.length > 1) {
        heading.addButton(button => button.setButtonText(`Approve all ${ready.length}`).onClick(() => this.host.confirm(
          `Approve ${plural(ready.length, 'review')}?`, 'Everything still ticked is written into the notes, including the parts you have not opened.', 'Approve all',
          () => { void this.decide(ready.map(review => decisionOf(review, this.draft(review)))); })));
      }
      for (const review of rows) this.card(el, review);
    }
  }

  private card(parent: HTMLElement, review: RecordValue): void {
    const id = text(review.id), open = this.open === id;
    const card = parent.createDiv({ cls: `research-vault-review${open ? ' is-open' : ''}` });
    const prefix = review.kind === 'concept' ? { new: 'New concept: ', lead: 'Your lead: ', update: 'Addition to ' }[text(review.mode)] ?? '' : '';
    const title = card.createEl('button', { text: `${open ? '▾' : '▸'} ${prefix}${text(review.title)}`, cls: 'research-vault-review-title' });
    if (text(review.label) && review.label !== review.title) title.createEl('small', { text: ` ${text(review.label)}` });
    title.addEventListener('click', () => { this.open = open ? undefined : id; this.render(); });
    if (!open) return;
    if (review.kind === 'concept') this.concept(card, review); else this.paper(card, review);
    const waiting = strings(review.waiting_for);
    if (waiting.length) card.createEl('p', { text: `Decide these drafts first: ${waiting.join(', ')}.`, cls: 'research-vault-warning' });
    new Setting(card.createDiv({ cls: 'research-vault-modal-footer' }))
      .addButton(button => button.setButtonText('Reject').onClick(() => {
        const reject = () => { void this.decide([{ id, decision: 'rejected' }]); };
        const [question, effect] = review.kind === 'concept' && review.mode === 'lead' ? ['Reject this draft?', 'Your lead stays as it is. A new draft comes when another document adds to it.']
          : review.kind === 'concept' ? ['Reject this concept?', 'No note is changed, and this proposal does not come back.']
          : review.kind === 'links' ? ['Reject these links?', 'No note is changed, and these links are not proposed again.']
            : review.replaces === true ? ['Reject the new reading?', 'The note stays as it is.']
              : ['Reject this draft?', 'No note is written. You can ask for a new reading later.'];
        this.host.confirm(question, effect, 'Reject', reject);
      }))
      .addButton(button => button.setButtonText('Approve').setCta().setDisabled(waiting.length > 0)
        .onClick(() => { void this.decide([decisionOf(review, this.draft(review))]); }));
  }

  private tick(parent: HTMLElement, checked: boolean, label: string, change: (value: boolean) => void): HTMLElement {
    const row = parent.createDiv({ cls: `research-vault-choice${checked ? '' : ' is-off'}` });
    const input = row.createEl('input', { type: 'checkbox' });
    input.checked = checked; input.setAttribute('aria-label', label);
    input.addEventListener('change', () => { change(input.checked); this.render(); });
    return row.createDiv({ cls: 'research-vault-choice-body' });
  }

  /** Rendered text that becomes an editor when clicked. */
  private editable(parent: HTMLElement, key: string, value: string, change: (value: string) => void): void {
    if (this.editing.has(key)) {
      const input = parent.createEl('textarea', { cls: 'research-vault-edit' });
      input.value = value;
      input.addEventListener('input', () => change(input.value));
      const done = parent.createEl('button', { text: 'Done' });
      done.addEventListener('click', () => { this.editing.delete(key); this.render(); });
      return;
    }
    const shown = parent.createDiv({ cls: 'research-vault-editable' });
    shown.setAttribute('title', 'Click to edit');
    markdown(this.app, value, shown, '', this);
    shown.addEventListener('click', () => { this.editing.add(key); this.render(); });
  }

  private link(parent: HTMLElement, link: RecordValue, checked: boolean, change: (value: boolean) => void, from = ''): void {
    const target = isRecord(link.target) ? link.target : {};
    const body = this.tick(parent, checked, `Link to ${text(target.label)}`, change);
    const line = body.createEl('p');
    line.createEl('span', { text: `${from}→ ` });
    line.createEl('em', { text: text(link.relation) });
    line.createEl('strong', { text: ` ${text(target.label)}` });
    if (target.waiting === true) line.createEl('small', { text: ' (added once that draft is approved)' });
    if (text(target.text)) markdown(this.app, text(target.text), body.createDiv({ cls: 'research-vault-quote' }), '', this);
    markdown(this.app, text(link.explanation), body.createDiv({ cls: 'setting-item-description' }), '', this);
  }

  private paper(card: HTMLElement, review: RecordValue): void {
    const id = text(review.id), draft = this.draft(review), whole = review.kind === 'paper';
    const note = text(review.note);
    if (whole && review.replaces === true) card.createEl('p', { text: 'A new reading. Approving replaces the gist and core ideas in the note; “Your additions” stay.', cls: 'research-vault-warning' });
    if ((!whole || review.replaces === true) && note) {
      const open = card.createEl('button', { text: 'Open note' });
      open.addEventListener('click', () => this.host.openNote(note));
    }
    if (whole && review.document_kind !== 'personal') {
      card.createEl('h4', { text: 'Gist' });
      this.editable(card, `${id} gist`, draft.gist, value => { draft.gist = value; });
    }
    if (text(review.coverage)) card.createEl('p', { text: text(review.coverage), cls: 'research-vault-warning' });
    card.createEl('h4', { text: whole ? 'Core ideas' : 'Ideas and their new links' });
    const links = records(review.links);
    for (const idea of records(review.ideas)) {
      const key = text(idea.id), own = links.filter(link => link.idea === idea.id), kept = draft.items.has(key);
      if (!whole && !own.length) continue;
      const body = whole ? this.tick(card, kept, 'Keep this idea', value => { if (value) draft.items.add(key); else draft.items.delete(key); })
        : card.createDiv({ cls: 'research-vault-choice-body' });
      const shown = draft.texts.get(key) ?? text(idea.text);
      if (whole) this.editable(body, `${id} ${key}`, shown, value => { draft.texts.set(key, value); });
      else markdown(this.app, shown, body.createDiv(), '', this);
      const sources = body.createEl('small');
      for (const reference of records(idea.references)) {
        const url = text(reference.url);
        if (/^zotero:\/\//.test(url)) sources.createEl('a', { text: text(reference.label), href: url });
        else sources.createEl('span', { text: text(reference.label) });
        sources.createEl('span', { text: ' ' });
      }
      if (idea.unverified === true) {
        body.createEl('p', { text: 'The quoted passage was not found on the cited page. Check it before keeping this idea:', cls: 'research-vault-warning' });
        for (const quote of strings(idea.quotes)) body.createDiv({ text: quote, cls: 'research-vault-quote' });
      }
      if (kept || !whole) {
        for (const link of own) {
          const linkId = text(link.id);
          this.link(body, link, draft.links.has(linkId), value => { if (value) draft.links.add(linkId); else dropLink(review, draft, linkId); });
        }
      }
    }
    if (!whole) return;
    const more = Number(review.kept_ideas) || 0;
    if (more) card.createEl('p', { text: `${plural(more, 'further idea')} of this document ${more === 1 ? 'is' : 'are'} remembered for later links but not shown in the note.`, cls: 'setting-item-description' });
    if (review.document_kind === 'personal') return;
    const questions = strings(review.questions);
    if (questions.length) card.createEl('h4', { text: 'Open questions' });
    for (const question of questions) {
      const body = this.tick(card, draft.questions.has(question), 'Keep this question', value => { if (value) draft.questions.add(question); else draft.questions.delete(question); });
      markdown(this.app, question, body, '', this);
    }
    const central = records(review.central_questions);
    if (central.length) {
      card.createEl('h4', { text: 'Your central questions' });
      new Setting(card).setName('Main question').setDesc('Gives this entry its color in the Research Log.').addDropdown(input => {
        input.addOption('', 'None');
        for (const question of central) input.addOption(text(question.note), text(question.title));
        input.setValue(draft.investigations[0] ?? '').onChange(value => {
          const rest = draft.investigations.slice(1).filter(note => note !== value);
          draft.investigations = value ? [value, ...rest] : [];
          this.render();
        });
      });
      const main = draft.investigations[0];
      if (main) {
        for (const question of central.filter(row => row.note !== main)) {
          const path = text(question.note);
          this.tick(card, draft.investigations.includes(path), `Also: ${text(question.title)}`, value => {
            draft.investigations = value ? [...draft.investigations, path] : draft.investigations.filter(note => note !== path);
          }).setText(`Also: ${text(question.title)}`);
        }
      }
    }
    new Setting(card).setName('Topics').setDesc('Separated by commas.').addText(input => input.setValue(draft.topics).onChange(value => { draft.topics = value; }));
  }

  private concept(card: HTMLElement, review: RecordValue): void {
    const id = text(review.id), draft = this.draft(review);
    if (review.mode === 'new') {
      new Setting(card).setName('Name').addText(input => input.setValue(draft.title).onChange(value => { draft.title = value; }));
    }
    for (const section of records(review.sections)) {
      const rows = records(section.statements);
      if (!rows.length) continue;
      card.createEl('h4', { text: text(section.title) });
      for (const statement of rows) {
        const key = text(statement.id);
        const body = this.tick(card, draft.items.has(key), 'Keep this statement', value => { if (value) draft.items.add(key); else draft.items.delete(key); });
        this.editable(body, `${id} ${key}`, draft.texts.get(key) ?? text(statement.text), value => { draft.texts.set(key, value); });
        body.createEl('small', { text: `From ${records(statement.sources).map(source => text(source.label)).join('; ')}` });
      }
    }
    const change = (set: Set<string>, key: string) => (value: boolean) => { if (value) set.add(key); else set.delete(key); };
    const uses = records(review.uses);
    if (uses.length) card.createEl('h4', { text: 'Links from the works that use it' });
    for (const use of uses) {
      const key = text(use.id);
      this.link(card, use, draft.links.has(key), change(draft.links, key), `${text(use.from)}: “${text(use.text)}” `);
    }
    const related = records(review.related);
    if (related.length) card.createEl('h4', { text: 'Related concepts' });
    for (const link of related) { const key = text(link.id); this.link(card, link, draft.related.has(key), change(draft.related, key)); }
  }
}
