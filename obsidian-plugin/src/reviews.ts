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

/** Where an entry belongs: existing fields and topics by the path of their note, proposed
 * ones by their title. The first topic is the main one and gives the entry its color. */
export interface Place { field: string; topics: string[] }
const placeOf = (row: RecordValue): Place => ({ field: text(row.field), topics: strings(row.topics) });
const placed = ({ field, topics }: Place): RecordValue => ({ field: field || null, topics: [...topics] });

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
  place: Place;
  // The notes of a review of places, each with what the user chooses for it.
  places: Map<string, Place>;
}

const statements = (review: RecordValue): RecordValue[] => records(review.sections).flatMap(section => records(section.statements));
const linksOf = (review: RecordValue): RecordValue[] => records(review.kind === 'concept' ? review.uses : review.links);

export function draftOf(review: RecordValue): Draft {
  const items = review.kind === 'concept' ? statements(review) : records(review.ideas), entries = review.kind === 'organize' ? records(review.entries) : [];
  return {
    title: text(review.title), gist: text(review.gist),
    items: new Set([...items, ...entries].map(item => text(item.id))), texts: new Map(),
    links: new Set(linksOf(review).map(link => text(link.id))),
    related: new Set(records(review.related).map(link => text(link.id))),
    questions: new Set(strings(review.questions)),
    place: placeOf(review), places: new Map(entries.map(entry => [text(entry.id), placeOf(entry)])),
  };
}

export function decisionOf(review: RecordValue, draft: Draft): RecordValue {
  const kept = (rows: RecordValue[], set: Set<string>) => rows.map(row => text(row.id)).filter(id => set.has(id));
  const decision: RecordValue = { id: review.id, decision: 'approved' };
  if (review.kind === 'organize') return { ...decision, entries: kept(records(review.entries), draft.items).map(id => ({ id, ...placed(draft.places.get(id)!) })) };
  if (review.kind === 'links') return { ...decision, links: kept(records(review.links), draft.links) };
  const edited = (rows: RecordValue[]) => Object.fromEntries(rows.map(row => [text(row.id), draft.texts.get(text(row.id))] as const)
    .filter((row): row is [string, string] => row[1] !== undefined && draft.items.has(row[0])));
  if (review.kind === 'concept') {
    return {
      ...decision, ...(review.mode === 'new' ? { title: draft.title } : {}),
      statements: kept(statements(review), draft.items), statement_texts: edited(statements(review)),
      links: kept(records(review.uses), draft.links), related: kept(records(review.related), draft.related),
      ...(review.mode === 'update' ? {} : placed(draft.place)),
    };
  }
  return {
    ...decision, gist: draft.gist,
    ideas: kept(records(review.ideas), draft.items), idea_texts: edited(records(review.ideas)),
    links: records(review.links).filter(link => draft.links.has(text(link.id)) && draft.items.has(text(link.idea))).map(link => text(link.id)),
    questions: strings(review.questions).filter(question => draft.questions.has(question)),
    ...placed(draft.place),
  };
}

const groups = [
  ['paper', 'Papers and works', 'Each becomes a note with the ideas and links you keep.'],
  ['links', 'New links', 'Found later between notes you already have.'],
  ['concept', 'Concepts', 'Notions used by several works, or rumors you asked about.'],
  ['organize', 'Fields and topics', 'A better place on the map for notes you already have.'],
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
    const prefix = review.kind === 'concept' ? { new: 'New concept: ', lead: 'Your rumor: ', update: 'Addition to ' }[text(review.mode)] ?? '' : '';
    const title = card.createEl('button', { text: `${open ? '▾' : '▸'} ${prefix}${text(review.title)}`, cls: 'research-vault-review-title' });
    if (text(review.label) && review.label !== review.title) title.createEl('small', { text: ` ${text(review.label)}` });
    title.addEventListener('click', () => { this.open = open ? undefined : id; this.render(); });
    if (!open) return;
    if (review.kind === 'concept') this.concept(card, review); else if (review.kind === 'organize') this.organize(card, review); else this.paper(card, review);
    const waiting = strings(review.waiting_for);
    if (waiting.length) card.createEl('p', { text: `Decide these drafts first: ${waiting.join(', ')}.`, cls: 'research-vault-warning' });
    new Setting(card.createDiv({ cls: 'research-vault-modal-footer' }))
      .addButton(button => button.setButtonText('Reject').onClick(() => {
        const reject = () => { void this.decide([{ id, decision: 'rejected' }]); };
        const [question, effect] = review.kind === 'concept' && review.mode === 'lead' ? ['Reject this draft?', 'Your rumor stays as it is. A new draft comes when another document adds to it.']
          : review.kind === 'concept' ? ['Reject this concept?', 'No note is changed, and this proposal does not come back.']
          : review.kind === 'organize' ? ['Reject these suggestions?', 'No note is changed. You can ask for new suggestions at any time.']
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
    if (link.yours === true) line.createEl('small', { text: ' (your link, kept in the new reading)' });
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
          this.link(body, link, draft.links.has(linkId), value => { if (value) draft.links.add(linkId); else draft.links.delete(linkId); });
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
    card.createEl('h4', { text: 'Field and topics' });
    this.place(card, review, draft.place);
  }

  /** The field and topics of one entry; `place` is changed by what the user chooses. */
  private place(card: HTMLElement, review: RecordValue, place: Place): void {
    const choices = isRecord(review.choices) ? review.choices : {}, fields = records(choices.fields), topics = records(choices.topics);
    const title = (row: RecordValue) => `${row.new === true ? 'New: ' : ''}${text(row.title)}`;
    const pick = (name: string, description: string, none: string, rows: RecordValue[], value: string, change: (value: string) => void) => {
      new Setting(card).setName(name).setDesc(description).addDropdown(input => {
        input.addOption('', none);
        for (const row of rows) input.addOption(text(row.value), title(row));
        input.setValue(value).onChange(next => { change(next); this.render(); });
      });
    };
    pick('Field', 'The one discipline it belongs to. The catalogue lists it there.', 'None', fields, place.field, value => { place.field = value; });
    pick('Main topic', 'Gives this entry its color in the Research Log.', 'None', topics, place.topics[0] ?? '', value => {
      const rest = place.topics.slice(1).filter(topic => topic !== value);
      place.topics = value ? [value, ...rest] : [];
    });
    if (place.topics.length) {
      for (const row of topics.filter(row => place.topics.indexOf(text(row.value)) > 0)) {
        this.tick(card, true, `Also: ${title(row)}`, () => { place.topics = place.topics.filter(topic => topic !== row.value); }).setText(`Also: ${title(row)}`);
      }
      const others = topics.filter(row => !place.topics.includes(text(row.value)));
      if (others.length) pick('Another topic', '', 'Add…', others, '', value => { if (value) place.topics = [...place.topics, value]; });
    }
    for (const [kind, rows, chosen] of [['field', fields, [place.field]], ['topic', topics, place.topics]] as const) {
      for (const row of rows.filter(row => row.new === true && chosen.includes(text(row.value)))) {
        card.createEl('p', { text: `New ${kind} “${text(row.title)}”: ${text(row.about)} Approving adds its note.`, cls: 'setting-item-description' });
      }
    }
  }

  private organize(card: HTMLElement, review: RecordValue): void {
    const id = text(review.id), draft = this.draft(review), choices = isRecord(review.choices) ? review.choices : {};
    const names = new Map([...records(choices.fields), ...records(choices.topics)].map(row => [text(row.value), `${text(row.title)}${row.new === true ? ' (new)' : ''}`]));
    const say = (place: Place) => `${names.get(place.field) ?? 'no field'} · ${place.topics.map(topic => names.get(topic) ?? topic).join(', ') || 'no topic'}`;
    for (const entry of records(review.entries)) {
      const key = text(entry.id), place = draft.places.get(key)!, editing = `${id} ${key}`, kept = draft.items.has(key);
      const body = this.tick(card, kept, `Change ${text(entry.label)}`, value => { if (value) draft.items.add(key); else draft.items.delete(key); });
      body.createEl('strong', { text: text(entry.label) });
      if (entry.title !== entry.label) body.createEl('small', { text: ` ${text(entry.title)}` });
      body.createEl('p', { text: `Now: ${say(placeOf(isRecord(entry.now) ? entry.now : {}))}`, cls: 'setting-item-description' });
      body.createEl('p', { text: `→ ${say(place)}` });
      if (!kept) continue;
      if (this.editing.has(editing)) this.place(body, review, place);
      const button = body.createEl('button', { text: this.editing.has(editing) ? 'Done' : 'Change' });
      button.addEventListener('click', () => { if (!this.editing.delete(editing)) this.editing.add(editing); this.render(); });
    }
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
    if (review.mode !== 'update') { card.createEl('h4', { text: 'Field and topics' }); this.place(card, review, draft.place); }
  }
}
