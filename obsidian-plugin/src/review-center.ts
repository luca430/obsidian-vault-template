import { ItemView, MarkdownView, Notice, Setting, TFile, WorkspaceLeaf } from 'obsidian';
import type { DropdownComponent } from 'obsidian';
import { keepScroll } from './dom';
import { RecordValue, isRecord } from './protocol';

// Tabs follow the order that keeps reviews valid: each step changes notes that the
// later steps depend on. The order is suggested, never enforced.
export const REVIEW_VIEW = 'research-vault-reviews';

export const TABS = [
  { id: 'summaries', kinds: ['claim'], label: 'Summaries',
    hint: 'Summary drafts rewrite literature and manuscript notes. Settle them first, so links that quote those notes stay valid.' },
  { id: 'concepts', kinds: ['consolidation'], label: 'Concepts',
    hint: 'Merge or separate similar concepts before approving the links that would create them. A merge done now needs no redirect notes.' },
  { id: 'links', kinds: ['link'], label: 'Links',
    hint: 'Links are grouped by concept. Approve or reject each relationship once its concept is settled.' },
  { id: 'revisions', kinds: ['revision'], label: 'Revisions',
    hint: 'Edit notes last: an edit makes pending reviews that quote the note stale. Mark a revision done once handled, apply its rewrite, or dismiss it.' },
  { id: 'removals', kinds: ['removal'], label: 'Removals',
    hint: 'Papers that left the collection. Decide each one in its review note.' },
] as const;
export type TabId = typeof TABS[number]['id'];

export type ChoiceAction = 'approve' | 'reject' | 'pending' | 'done' | 'dismiss' | 'rewrite' | 'draft' | 'redraft' | 'refresh';
export interface Choice { action: ChoiceAction; token?: string; replacements?: string[] }
export type GroupChoice = 'separate' | 'merge' | 'compare';
// Choices that run an agent when applied; concept groups do unless kept separate.
const AGENT_CHOICES: ChoiceAction[] = ['draft', 'redraft'];

export interface ReviewHost {
  busy(): boolean;
  load(): Promise<RecordValue | undefined>;
  /** Run every choice in one command; returns results, the approval preview and fresh window contents. */
  submit(request: RecordValue): Promise<RecordValue | undefined>;
  /** Show the preview of approvals and apply it on confirmation, then call done. */
  applyPreview(preview: RecordValue, done: () => void): void;
  compare(catalog: RecordValue[], tab: TabId): void;
  confirm(title: string, message: string, proceed: () => void, label?: string): void;
  closed(): void;
}

const text = (value: unknown): string => typeof value === 'string' ? value : '';
const records = (value: unknown): RecordValue[] => Array.isArray(value) ? value.filter(isRecord) : [];
const STATES: Record<string, string> = {
  'ready': 'Ready to apply', 'needs-review': 'Awaiting your decision', 'needs-revalidation': 'Needs refresh',
  'blocked': 'Blocked', 'possible-duplicate': 'Possible duplicate concept',
};

export function tabCounts(report: RecordValue): Record<TabId, number> {
  const items = records(report.items);
  const counts = {} as Record<TabId, number>;
  for (const tab of TABS) counts[tab.id] = items.filter(item => (tab.kinds as readonly string[]).includes(text(item.kind))).length;
  counts.concepts += records(report.concept_candidates).length;
  return counts;
}

/** The first tab in the suggested order that still has work. */
export function suggestedTab(report: RecordValue): TabId {
  const counts = tabCounts(report);
  return TABS.find(tab => counts[tab.id] > 0)?.id ?? 'summaries';
}

/** The choices offered for one review, in display order. */
export function choiceOptions(item: RecordValue): [ChoiceAction | '', string][] {
  const kind = text(item.kind), summary = isRecord(item.summary) ? item.summary : {};
  if (kind === 'removal') return [];
  const options: [ChoiceAction | '', string][] = [['', 'Decide later']];
  if (kind === 'revision') {
    options.push(['done', 'Done: I handled it'], ['dismiss', 'Dismiss']);
    if (summary.editable === true) {
      if (isRecord(summary.draft)) options.push(['rewrite', 'Apply the rewrite'], ['redraft', 'Draft a new rewrite (agent)']);
      else options.push(['draft', 'Draft a rewrite (agent)']);
    }
  } else {
    options.push(['approve', item.decision === 'approved' ? 'Approve and apply' : 'Approve'], ['reject', 'Reject']);
    if (item.decision === 'approved') options.push(['pending', 'Back to pending']);
  }
  if (item.state === 'needs-revalidation' && item.refreshable === true) options.push(['refresh', 'Refresh this review']);
  return options;
}

/** Approved reviews start selected for application; nothing else is chosen for the user. */
export function defaultChoices(report: RecordValue): Map<string, Choice> {
  const choices = new Map<string, Choice>();
  for (const item of records(report.items)) {
    if (item.decision === 'approved' && choiceOptions(item).some(([option]) => option === 'approve')) choices.set(text(item.id), { action: 'approve' });
  }
  return choices;
}

/** Choices still offered after a reload: a reload never drops work in progress, but a
 * choice for a review that is gone, changed state or got a new draft is dropped. */
export function keptChoices(previous: Map<string, Choice>, report: RecordValue): Map<string, Choice> {
  const choices = defaultChoices(report);
  const items = new Map(records(report.items).map(item => [text(item.id), item]));
  for (const [id, choice] of previous) {
    const item = items.get(id);
    if (!item || !choiceOptions(item).some(([option]) => option === choice.action)) continue;
    const draft = isRecord(item.summary) && isRecord(item.summary.draft) ? item.summary.draft : {};
    if (choice.action === 'rewrite' && choice.token !== text(draft.token)) continue;
    choices.set(id, choice);
  }
  return choices;
}

export function buildRequest(choices: Map<string, Choice>, groups: Map<string, GroupChoice>): RecordValue {
  return {
    choices: [...choices].map(([id, choice]) => choice.action === 'rewrite'
      ? { id, action: 'rewrite', token: choice.token ?? '', replacements: choice.replacements ?? [] }
      : { id, action: choice.action }),
    consolidations: [...groups].map(([id, group]) => group === 'separate' ? { id, separate: true } : { id, merge: group === 'merge' }),
  };
}

export function agentCalls(choices: Map<string, Choice>, groups: Map<string, GroupChoice>): number {
  return [...choices.values()].filter(choice => AGENT_CHOICES.includes(choice.action)).length +
    [...groups.values()].filter(group => group !== 'separate').length;
}

function conceptName(path: string): string {
  return path.replace(/^Concepts\//, '').replace(/\.md$/, '');
}

/**
 * Reviews in a workspace pane beside the notes, so a note stays readable and editable
 * while its reviews are decided. Obsidian may restore the pane at startup before any
 * command ran: it then offers to load the reviews instead of running Python on its own.
 */
export class ReviewCenterView extends ItemView {
  private report?: RecordValue;
  private tab: TabId = 'summaries';
  private choices = new Map<string, Choice>();
  private groups = new Map<string, GroupChoice>();
  // The user's version of each rewrite's new passages by review and draft, kept across re-renders.
  private replacements = new Map<string, string[]>();
  private dropdowns = new Map<string, DropdownComponent>();
  private footer?: HTMLElement;
  private tabButtons = new Map<TabId, HTMLElement>();
  private messages: string[] = [];
  private working = false;
  constructor(leaf: WorkspaceLeaf, private host: ReviewHost) { super(leaf); }
  getViewType(): string { return REVIEW_VIEW; }
  getDisplayText(): string { return 'Reviews'; }
  getIcon(): string { return 'list-checks'; }
  async onOpen(): Promise<void> { this.contentEl.addClass('research-vault-view'); this.render(false); }
  async onClose(): Promise<void> { this.contentEl.empty(); this.host.closed(); }

  /** Show a newly loaded report, on the given tab or the first with work. Choices
   * still offered stay chosen: reloading never discards decisions in progress. */
  show(report: RecordValue, tab?: TabId): void {
    const first = !this.report;
    this.choices = this.report ? keptChoices(this.choices, report) : defaultChoices(report);
    const candidates = new Set(records(report.concept_candidates).map(group => text(group.id)));
    for (const id of [...this.groups.keys()]) if (!candidates.has(id)) this.groups.delete(id);
    this.report = report;
    const changed = first || (tab !== undefined && tab !== this.tab);
    if (first || tab) this.tab = tab ?? suggestedTab(report);
    this.render(!changed);
  }

  /** Open a note; with lines, scroll to them and select them when the note is in the editor. */
  private openFile(file: string, lines?: number[]): void {
    const target = this.app.vault.getAbstractFileByPath(file);
    if (!(target instanceof TFile)) { new Notice(`${file} is not in this vault.`); return; }
    // The most recent note pane, never this one: reviews stay visible beside the note.
    const leaf = this.app.workspace.getLeaf(false);
    if (!lines) { void leaf.openFile(target); return; }
    // Editor lines count from 0; review lines count from 1, as the editor shows them.
    const [first, last] = [lines[0] - 1, (lines[1] ?? lines[0]) - 1];
    void leaf.openFile(target, { eState: { line: first } }).then(() => {
      const view = leaf.view;
      if (!(view instanceof MarkdownView) || view.getMode() !== 'source') return;
      const editor = view.editor;
      if (last >= editor.lineCount()) return;  // The note changed since the pane loaded.
      const from = { line: first, ch: 0 }, to = { line: last, ch: editor.getLine(last).length };
      editor.setSelection(from, to);
      editor.scrollIntoView({ from, to }, true);
    });
  }

/** After a batch ran: its choices are done, so every choice starts afresh. */
  private reset(report: RecordValue): void {
    this.report = report;
    this.choices = defaultChoices(report);
    this.groups.clear();
    this.replacements.clear();
  }

  /** Load the reviews again, for example after editing a note they quote. */
  private async reload(): Promise<void> {
    if (this.host.busy()) { new Notice('A Research Vault command is already running.'); return; }
    const report = await this.host.load();
    if (report) this.show(report);
  }

  /** Rebuild the pane; keep the scroll position unless the list itself changes (tab switch).
   * Choosing never rebuilds: it only updates the tab counts and the Apply bar. */
  render(keep = true): void {
    if (keep) { keepScroll(this.contentEl, () => this.build(this.contentEl)); return; }
    this.build(this.contentEl);
    this.contentEl.scrollTop = 0;
  }

  private tabLabel(index: number): string {
    const report = this.report ?? {};
    const tab = TABS[index], counts = tabCounts(report), chosen = this.chosenIn(tab.id);
    const next = suggestedTab(report);
    return `${index + 1}. ${tab.label} (${counts[tab.id]})${chosen ? ` · ${chosen} chosen` : ''}${tab.id === next && counts[tab.id] ? ' · next' : ''}`;
  }

  /** Reflect a changed choice without touching the list, so the scroll position stays. */
  private updateChrome(): void {
    TABS.forEach((tab, index) => this.tabButtons.get(tab.id)?.setText(this.tabLabel(index)));
    this.renderFooter();
  }

  private build(el: HTMLElement): void {
    el.empty();
    this.dropdowns.clear();
    el.createEl('h2', { text: 'Reviews' });
    const report = this.report;
    if (!report) {
      el.createEl('p', { text: 'Reviews are not loaded yet.', cls: 'setting-item-description' });
      new Setting(el).addButton(button => button.setButtonText('Load reviews').setCta().onClick(() => { void this.reload(); }));
      return;
    }
    el.createEl('p', { text: 'Choose what to do with each review, in any tab, then press Apply choices: everything runs together. Suggested order: Summaries, Concepts, Links, Revisions. Notes open in the pane beside this one.', cls: 'setting-item-description' });
    for (const message of this.messages) el.createEl('p', { text: message, cls: 'research-vault-review-message' });
    const bar = el.createDiv({ cls: 'research-vault-tabs' });
    this.tabButtons.clear();
    TABS.forEach((tab, index) => {
      const button = bar.createEl('button', { text: this.tabLabel(index), cls: tab.id === this.tab ? 'mod-cta' : '' });
      button.addEventListener('click', () => { this.tab = tab.id; this.render(false); });
      this.tabButtons.set(tab.id, button);
    });
    const current = TABS.find(tab => tab.id === this.tab) ?? TABS[0];
    el.createEl('p', { text: current.hint });
    const body = el.createDiv({ cls: 'research-vault-review-list' });
    if (current.id === 'concepts') this.renderConcepts(body, report);
    const items = records(report.items).filter(item => (current.kinds as readonly string[]).includes(text(item.kind)));
    if (current.id === 'links') this.renderLinks(body, items);
    else for (const item of items) this.renderItem(body, item);
    if (!items.length && !(current.id === 'concepts' && records(report.concept_candidates).length)) {
      body.createEl('p', { text: 'Nothing to review here.' });
    }
    this.footer = el.createDiv({ cls: 'research-vault-review-footer' });
    this.renderFooter();
  }

  private chosenIn(tab: TabId): number {
    const kinds = (TABS.find(t => t.id === tab)?.kinds ?? []) as readonly string[];
    const ids = new Set(records(this.report?.items).filter(item => kinds.includes(text(item.kind))).map(item => text(item.id)));
    return [...this.choices.keys()].filter(id => ids.has(id)).length + (tab === 'concepts' ? this.groups.size : 0);
  }

  private renderFooter(): void {
    const footer = this.footer;
    if (footer) keepScroll(footer, () => this.buildFooter(footer));
  }

  private buildFooter(footer: HTMLElement): void {
    footer.empty();
    const total = this.choices.size + this.groups.size;
    const calls = agentCalls(this.choices, this.groups);
    footer.createEl('p', { text: total ? `${total} ${total === 1 ? 'choice' : 'choices'}${calls ? `, ${calls} of them ${calls === 1 ? 'runs' : 'run'} an agent` : ''}.` : 'No choices yet.' });
    new Setting(footer)
      .addButton(button => button.setButtonText('Close').onClick(() => this.leaf.detach()))
      .addButton(button => button.setButtonText('Reload').setDisabled(this.working).onClick(() => { void this.reload(); }))
      .addButton(button => button.setButtonText(this.working ? 'Working…' : 'Apply choices').setCta().setDisabled(this.working || !total).onClick(() => {
        if (calls) {
          this.host.confirm('Apply choices',
            `${calls} of your choices run an agent (one LLM call each). Drafts and merges appear in this pane for you to review; nothing they produce is written until you apply it.`,
            () => { void this.submit(); }, 'Apply choices');
        } else void this.submit();
      }));
  }

  async submit(): Promise<void> {
    if (this.working) return;
    if (this.host.busy()) { new Notice('A Research Vault command is already running.'); return; }
    this.working = true; this.messages = []; this.renderFooter();
    try {
      const result = await this.host.submit(buildRequest(this.choices, this.groups));
      if (!result) return;
      const results = records(result.results);
      const failed = results.filter(r => r.ok !== true);
      this.messages = failed.map(r => `Not done (${text(r.action)}): ${text(r.error)}`);
      for (const r of results) {
        if (isRecord(r.result) && typeof r.result.message === 'string') this.messages.push(r.result.message);
      }
      new Notice(`${results.length - failed.length} of ${results.length} choices done.`);
      if (isRecord(result.readiness)) this.reset(result.readiness);
      const preview = isRecord(result.preview) ? result.preview : undefined;
      if (preview && Array.isArray(preview.selected_ids) && preview.selected_ids.length) {
        this.host.applyPreview(preview, () => { void this.reload(); });
      }
    } finally { this.working = false; this.render(); }
  }

  choose(id: string, action: ChoiceAction | '', item?: RecordValue): void {
    if (!action) { this.choices.delete(id); return; }
    if (action === 'rewrite' && item) {
      const draft = isRecord(item.summary) && isRecord(item.summary.draft) ? item.summary.draft : {};
      this.choices.set(id, { action, token: text(draft.token), replacements: this.replacementsFor(id, draft) });
    } else this.choices.set(id, { action });
  }

  private replacementsFor(id: string, draft: RecordValue): string[] {
    const key = `${id}:${text(draft.token)}`;
    if (!this.replacements.has(key)) this.replacements.set(key, records(draft.edits).map(edit => text(edit.replacement)));
    return this.replacements.get(key)!;
  }

  private choiceControl(setting: Setting, item: RecordValue): void {
    const id = text(item.id);
    const options = choiceOptions(item);
    if (!options.length) return;
    setting.addDropdown(dropdown => {
      for (const [value, label] of options) dropdown.addOption(value, label);
      dropdown.setValue(this.choices.get(id)?.action ?? '');
      dropdown.onChange(value => { this.choose(id, value as ChoiceAction | '', item); this.updateChrome(); });
      this.dropdowns.set(id, dropdown);
    });
  }

  private renderConcepts(el: HTMLElement, report: RecordValue): void {
    for (const group of records(report.concept_candidates)) {
      const id = text(group.id);
      const row = el.createDiv({ cls: 'research-vault-review' });
      row.createEl('h4', { text: 'Similar concepts' });
      row.createEl('p', { text: text(group.reason) });
      for (const member of records(group.members)) row.createEl('p', { text: `• ${text(member.path)}` });
      new Setting(row).setName('Choice').addDropdown(dropdown => {
        dropdown.addOption('', 'Decide later');
        if (records(group.members).length > 1) dropdown.addOption('separate', 'Keep separate: they are different (no agent)');
        dropdown.addOption('merge', 'Merge: the agent drafts the merged concept');
        dropdown.addOption('compare', 'Let the agent compare them');
        dropdown.setValue(this.groups.get(id) ?? '');
        dropdown.onChange(value => {
          if (value === 'separate' || value === 'merge' || value === 'compare') this.groups.set(id, value); else this.groups.delete(id);
          this.updateChrome();
        });
      });
    }
    const catalog = records(report.concept_catalog);
    if (catalog.length) {
      new Setting(el).setName('Concepts with different names').setDesc('Select concepts the name-based search did not group.')
        .addButton(button => button.setButtonText('Choose concepts').onClick(() => this.host.compare(catalog, 'concepts')));
    }
  }

  /** One card per concept, with each proposed relationship to it. */
  private renderLinks(el: HTMLElement, items: RecordValue[]): void {
    const groups = new Map<string, RecordValue[]>();
    for (const item of items) {
      const target = isRecord(item.summary) ? text(item.summary.target) : '';
      groups.set(target, [...(groups.get(target) ?? []), item]);
    }
    for (const [target, members] of groups) {
      const card = el.createDiv({ cls: 'research-vault-review' });
      card.createEl('h4', { text: conceptName(target) || 'Link' });
      const concept = members.map(m => isRecord(m.summary) ? m.summary.new_concept : undefined).find(isRecord);
      if (concept) card.createEl('p', { text: `New concept "${text(concept.title)}": ${text(concept.body)}` });
      if (members.length > 1) {
        new Setting(card).setName(`All ${members.length} relationships`).addDropdown(dropdown => {
          dropdown.addOption('', 'Choose for each').addOption('approve', 'Approve all').addOption('reject', 'Reject all');
          dropdown.onChange(value => {
            for (const member of members) {
              if (value && choiceOptions(member).some(([option]) => option === value)) {
                this.choose(text(member.id), value as ChoiceAction);
                this.dropdowns.get(text(member.id))?.setValue(value);
              }
            }
            this.updateChrome();
          });
        });
      }
      for (const member of members) {
        const summary = isRecord(member.summary) ? member.summary : {};
        const row = card.createDiv({ cls: 'research-vault-review-row' });
        const setting = new Setting(row)
          .setName(`${text(summary.source)} → ${text(summary.relationship)}`)
          .setDesc(`${STATES[text(member.state)] ?? text(member.state)}${member.decision === 'approved' ? ' · approved' : ''}. ${text(summary.justification)}`);
        this.differences(row, member);
        setting.addButton(button => button.setButtonText('Open note').onClick(() => this.openFile(text(member.path))));
        this.choiceControl(setting, member);
      }
    }
  }

  private differences(row: HTMLElement, item: RecordValue): void {
    const differences = records(item.differences);
    if (!differences.length) return;
    const details = row.createEl('details');
    details.createEl('summary', { text: `${STATES[text(item.state)] ?? ''}: ${text(item.reason)}` });
    for (const difference of differences) {
      const diff = text(difference.diff) || text(difference.reason);
      details.createEl('pre', { text: `${text(difference.note)}\n${diff.slice(0, 16000)}`, cls: 'research-vault-diagnostic' });
    }
  }

  private renderItem(el: HTMLElement, item: RecordValue): void {
    const kind = text(item.kind), summary = isRecord(item.summary) ? item.summary : {};
    const row = el.createDiv({ cls: 'research-vault-review' });
    row.createEl('h4', { text: heading(kind, summary, text(item.path)) });
    row.createEl('p', { text: `${STATES[text(item.state)] ?? text(item.state)}${item.decision === 'approved' ? ' · approved' : ''}. ${text(item.reason)}`, cls: 'setting-item-description' });
    describe(row, kind, summary);
    this.differences(row, item);
    if (kind === 'revision') { this.renderLocations(row, summary); this.renderRewrite(row, item, summary); }
    const controls = new Setting(row);
    controls.addButton(button => button.setButtonText('Open review').onClick(() => this.openFile(text(item.path))));
    if (kind === 'revision') {
      controls.addButton(button => button.setButtonText('Open note').onClick(() => this.openFile(text(summary.note))));
      if (summary.editable !== true) {
        controls.addButton(button => button.setButtonText('Copy suggestion').onClick(() => {
          void navigator.clipboard.writeText(text(summary.suggestion)).then(() => new Notice('Suggestion copied.'));
        }));
      }
    }
    this.choiceControl(controls, item);
  }

  /** Where the revision applies: the lines of each quoted passage, with a button to go there. */
  private renderLocations(row: HTMLElement, summary: RecordValue): void {
    const locations = records(summary.locations);
    if (!locations.length) return;
    const box = row.createDiv({ cls: 'research-vault-locations' });
    for (const location of locations) {
      const note = text(location.note), ranges = lineRanges(location.lines);
      const other = note === text(summary.note) ? '' : ` in ${note}`;
      const setting = new Setting(box)
        .setName(ranges.length ? `${ranges.map(describeLines).join(', ')}${other}` : `Not found in the current note${other}`)
        .setDesc(ranges.length ? text(location.quote) : `The passage may have changed since this review was proposed: ${text(location.quote)}`);
      for (const range of ranges) {
        setting.addButton(button => button.setButtonText(`Go to line ${range[0]}`).onClick(() => this.openFile(note, range)));
      }
    }
  }

  /** The drafted rewrite: each new passage can be changed before it is applied. */
  private renderRewrite(row: HTMLElement, item: RecordValue, summary: RecordValue): void {
    if (summary.draft_stale === true) row.createEl('p', { text: 'The note changed after the rewrite was drafted. Draft a new rewrite to apply one.', cls: 'setting-item-description' });
    if (!isRecord(summary.draft)) return;
    const id = text(item.id), draft = summary.draft;
    const box = row.createDiv({ cls: 'research-vault-rewrite' });
    box.createEl('p', { text: `Drafted rewrite: ${text(draft.explanation)}` });
    box.createEl('p', { text: text(draft.persistence), cls: 'setting-item-description' });
    const replacements = this.replacementsFor(id, draft);
    records(draft.edits).forEach((edit, index) => {
      const current = box.createEl('details');
      const ranges = lineRanges(edit.lines);
      current.createEl('summary', { text: `Passage ${index + 1}: current text${ranges.length ? ` (${ranges.map(describeLines).join(', ')})` : ''}` });
      current.createEl('pre', { text: text(edit.original), cls: 'research-vault-diagnostic' });
      box.createEl('p', { text: `Passage ${index + 1}: new text (you can change it)`, cls: 'setting-item-description' });
      const area = box.createEl('textarea', { cls: 'research-vault-rewrite-text' });
      area.value = replacements[index] ?? '';
      area.addEventListener('input', () => {
        replacements[index] = area.value;
        // Changing the new text means you want this rewrite applied.
        if (this.choices.get(id)?.action !== 'rewrite') {
          this.choose(id, 'rewrite', item);
          this.dropdowns.get(id)?.setValue('rewrite');
          this.renderFooter();
        }
      });
    });
  }
}

/** Valid [first, last] line pairs from a review summary. */
function lineRanges(value: unknown): number[][] {
  if (!Array.isArray(value)) return [];
  return value.filter((range): range is number[] => Array.isArray(range) && range.length === 2
    && range.every(line => Number.isInteger(line) && line > 0) && range[0] <= range[1]);
}

function describeLines(range: number[]): string {
  return range[0] === range[1] ? `Line ${range[0]}` : `Lines ${range[0]}–${range[1]}`;
}

function heading(kind: string, summary: RecordValue, path: string): string {
  if (kind === 'revision' || kind === 'claim' || kind === 'removal') return text(summary.note) || path;
  if (kind === 'consolidation') return `Proposed ${text(summary.operation)}: ${Array.isArray(summary.members) ? summary.members.join(', ') : path}`;
  return path;
}

/** Why the summary was held back: each quote that failed verification, beside the closest source text. */
function claimWarnings(row: HTMLElement, summary: RecordValue): void {
  const count = typeof summary.warnings === 'number' ? summary.warnings : 0;
  if (!count) return;
  const details = row.createEl('details');
  details.open = true;
  details.createEl('summary', { text: `Verification warnings (${count}): compare each quote with the PDF before approving` });
  const shown = records(summary.warning_details);
  for (const warning of shown) {
    const box = details.createDiv({ cls: 'research-vault-claim-warning' });
    box.createEl('p', { text: `${text(warning.source)}, ${text(warning.locator)}: ${text(warning.message)}` });
    if (warning.found_now === true) {
      box.createEl('p', { text: 'The current check finds this quote on the cited page, so this warning is outdated.', cls: 'setting-item-description' });
    }
    box.createEl('p', { text: 'Quoted in the draft:', cls: 'setting-item-description' });
    box.createEl('pre', { text: text(warning.quote), cls: 'research-vault-diagnostic' });
    if (text(warning.closest)) {
      box.createEl('p', { text: 'Closest extracted text on that page (found by similarity; check the PDF):', cls: 'setting-item-description' });
      box.createEl('pre', { text: text(warning.closest), cls: 'research-vault-diagnostic' });
    } else if (warning.found_now !== true) {
      box.createEl('p', { text: 'No similar passage was found on that page.', cls: 'setting-item-description' });
    }
  }
  if (count > shown.length) {
    const more = count - shown.length;
    details.createEl('p', { text: `${more} more ${more === 1 ? 'warning is' : 'warnings are'} listed in the review file.`, cls: 'setting-item-description' });
  }
}

function describe(row: HTMLElement, kind: string, summary: RecordValue): void {
  const line = (label: string, value: unknown) => { if (text(value)) row.createEl('p', { text: `${label}: ${text(value)}` }); };
  if (kind === 'revision') {
    line('Reason', summary.reason); line('Suggestion', summary.suggestion);
    if (summary.editable !== true) row.createEl('p', { text: 'This is your own note: edit it yourself, then mark the revision done.', cls: 'setting-item-description' });
  } else if (kind === 'claim') {
    line('Draft title', summary.title);
    if (summary.edited === true) row.createEl('p', { text: 'You edited this draft in its review file: the note gets your edited text.', cls: 'setting-item-description' });
    claimWarnings(row, summary);
  } else if (kind === 'consolidation') {
    if (isRecord(summary.canonical)) {
      line(`Merged concept "${text(summary.canonical.title)}" at ${text(summary.canonical.path)}`, summary.canonical.body);
      if (Array.isArray(summary.canonical.aliases) && summary.canonical.aliases.length) line('Aliases', summary.canonical.aliases.join(', '));
    }
    line('Explanation', summary.explanation); line('Distinctions', summary.distinctions);
  }
}
