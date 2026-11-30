import { App, Modal, Notice, Setting, TFile } from 'obsidian';
import { ReviewSelection } from './execution';
import { RecordValue, isRecord, redact } from './protocol';

// Tabs follow the order that keeps reviews valid: each step changes notes that the
// later steps depend on. The order is suggested, never enforced.
export const TABS = [
  { id: 'summaries', kinds: ['claim'], label: 'Summaries',
    hint: 'Summary drafts rewrite literature and manuscript notes. Settle them first, so links that quote those notes stay valid.' },
  { id: 'concepts', kinds: ['consolidation'], label: 'Concepts',
    hint: 'Merge or separate similar concepts before approving the links that would create them. A merge done now needs no redirect notes.' },
  { id: 'links', kinds: ['link'], label: 'Links',
    hint: 'Approve or reject links once their concepts are settled. Approved links are applied after a preview of every changed file.' },
  { id: 'revisions', kinds: ['revision'], label: 'Revisions',
    hint: 'Edit notes last: an edit makes pending reviews that quote the note stale. Mark each revision done once handled, or dismiss it.' },
  { id: 'removals', kinds: ['removal'], label: 'Removals',
    hint: 'Papers that left the collection. Decide each one in its review note.' },
] as const;
export type TabId = typeof TABS[number]['id'];
export type ReviewAction = 'decide' | 'done' | 'draftEdit' | 'applyEdit' | 'consolidate';

export interface ReviewHost {
  busy(): boolean;
  load(): Promise<RecordValue | undefined>;
  act(action: ReviewAction, selection: ReviewSelection): Promise<RecordValue | undefined>;
  preview(ids: string[], tab: TabId): void;
  refresh(id: string): void;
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

export class ReviewCenterModal extends Modal {
  private selected = new Set<string>();
  // Set when the window closes to hand over to another command (preview, refresh, compare).
  private handedOff = false;
  constructor(app: App, private host: ReviewHost, private report: RecordValue, private tab: TabId = suggestedTab(report)) { super(app); }
  onOpen(): void { this.render(); }
  onClose(): void { this.contentEl.empty(); if (!this.handedOff) this.host.closed(); }

  private handOff(next: () => void): void { this.handedOff = true; this.close(); next(); }

  private async run(action: ReviewAction, selection: ReviewSelection): Promise<RecordValue | undefined> {
    if (this.host.busy()) { new Notice('A Research Vault command is already running.'); return undefined; }
    const result = await this.host.act(action, selection);
    if (result) await this.reload();
    return result;
  }

  private async reload(): Promise<void> {
    const report = await this.host.load();
    if (report) { this.report = report; this.render(); }
  }

  private openFile(file: string): void {
    const target = this.app.vault.getAbstractFileByPath(file);
    if (target instanceof TFile) void this.app.workspace.getLeaf(false).openFile(target);
    else new Notice(`${file} is not in this vault.`);
  }

  render(): void {
    const el = this.contentEl;
    el.empty();
    el.createEl('h2', { text: 'Reviews' });
    el.createEl('p', { text: 'Suggested order: Summaries, Concepts, Links, Revisions. Following it avoids stale reviews; it is not enforced.', cls: 'setting-item-description' });
    const counts = tabCounts(this.report);
    const next = suggestedTab(this.report);
    const bar = el.createDiv({ cls: 'research-vault-tabs' });
    TABS.forEach((tab, index) => {
      const label = `${index + 1}. ${tab.label} (${counts[tab.id]})${tab.id === next && counts[tab.id] ? ' · next' : ''}`;
      const button = bar.createEl('button', { text: label, cls: tab.id === this.tab ? 'mod-cta' : '' });
      button.addEventListener('click', () => { this.tab = tab.id; this.selected.clear(); this.render(); });
    });
    const current = TABS.find(tab => tab.id === this.tab) ?? TABS[0];
    el.createEl('p', { text: current.hint });
    if (current.id === 'concepts') this.renderConcepts(el);
    const items = records(this.report.items).filter(item => (current.kinds as readonly string[]).includes(text(item.kind)));
    for (const item of items) this.renderItem(el, item);
    if (!items.length && !(current.id === 'concepts' && records(this.report.concept_candidates).length)) {
      el.createEl('p', { text: 'Nothing to review here.' });
    }
    if (items.some(item => item.state === 'ready')) {
      new Setting(el).addButton(button => button.setButtonText('Preview selected').setCta().onClick(() => {
        if (!this.selected.size) { new Notice('Select at least one ready approval.'); return; }
        const ids = [...this.selected];
        this.handOff(() => this.host.preview(ids, this.tab));
      }));
    }
  }

  private renderConcepts(el: HTMLElement): void {
    for (const group of records(this.report.concept_candidates)) {
      const row = el.createDiv({ cls: 'research-vault-review' });
      row.createEl('h4', { text: 'Similar concepts' });
      row.createEl('p', { text: text(group.reason) });
      for (const member of records(group.members)) row.createEl('p', { text: `• ${text(member.path)}` });
      new Setting(row)
        .addButton(button => button.setButtonText('Merge').setCta().onClick(() => {
          this.host.confirm('Merge these concepts',
            'You decide that these are one concept. The consolidation agent drafts the merged definition (one LLM call). The draft appears here as a pending merge for you to inspect and apply.',
            () => { void this.run('consolidate', { id: text(group.id), merge: true }); }, 'Draft merge');
        }))
        .addButton(button => button.setButtonText('Let the agent compare').onClick(() => {
          this.host.confirm('Compare these concepts',
            'The consolidation agent proposes merging, keeping them separate, or relating them (one LLM call). The proposal appears here for your decision.',
            () => { void this.run('consolidate', { id: text(group.id) }); }, 'Compare');
        }));
    }
    const catalog = records(this.report.concept_catalog);
    if (catalog.length) {
      new Setting(el).setName('Concepts with different names').setDesc('Select concepts the name-based search did not group.')
        .addButton(button => button.setButtonText('Choose concepts').onClick(() => this.handOff(() => this.host.compare(catalog, 'concepts'))));
    }
  }

  private renderItem(el: HTMLElement, item: RecordValue): void {
    const id = text(item.id), kind = text(item.kind), summary = isRecord(item.summary) ? item.summary : {};
    const row = el.createDiv({ cls: 'research-vault-review' });
    row.createEl('h4', { text: heading(kind, summary, text(item.path)) });
    row.createEl('p', { text: `${STATES[text(item.state)] ?? text(item.state)}${item.decision === 'approved' ? ' · approved' : ''}. ${text(item.reason)}` });
    describe(row, kind, summary);
    for (const difference of records(item.differences)) {
      const diff = text(difference.diff) || text(difference.reason);
      row.createEl('pre', { text: `${text(difference.note)}\n${diff.slice(0, 16000)}`, cls: 'research-vault-diagnostic' });
    }
    const controls = new Setting(row);
    controls.addButton(button => button.setButtonText('Open review').onClick(() => this.openFile(text(item.path))));
    if (item.state === 'needs-revalidation' && item.refreshable === true) {
      controls.addButton(button => button.setButtonText('Refresh review').onClick(() => this.handOff(() => this.host.refresh(id))));
    }
    if (kind === 'revision') { this.revisionControls(controls, id, summary); return; }
    if (kind === 'removal') return;
    if (item.decision === 'approved') {
      controls.addButton(button => button.setButtonText('Back to pending').onClick(() => { void this.run('decide', { id, status: 'pending' }); }));
    } else {
      controls.addButton(button => button.setButtonText('Approve').setCta().onClick(() => { void this.run('decide', { id, status: 'approved' }); }));
    }
    controls.addButton(button => button.setButtonText('Reject').setWarning().onClick(() => { void this.run('decide', { id, status: 'rejected' }); }));
    if (item.state === 'ready') {
      this.selected.add(id);
      controls.addToggle(toggle => toggle.setValue(true).onChange(value => {
        if (value) this.selected.add(id); else this.selected.delete(id);
      }));
    }
  }

  private revisionControls(controls: Setting, id: string, summary: RecordValue): void {
    const note = text(summary.note);
    controls.addButton(button => button.setButtonText('Done').setCta().onClick(() => { void this.run('done', { id }); }));
    controls.addButton(button => button.setButtonText('Dismiss').onClick(() => { void this.run('decide', { id, status: 'rejected' }); }));
    if (summary.editable === true) {
      controls.addButton(button => button.setButtonText(summary.has_draft === true ? 'Show edit' : 'Draft edit').onClick(() => {
        const start = () => { void this.draft(id, false); };
        if (summary.has_draft === true) start();
        else this.host.confirm('Draft the edit', `The editing agent drafts the change to ${note} (one LLM call). You see the exact diff before anything is written.`, start, 'Draft edit');
      }));
    } else {
      controls.addButton(button => button.setButtonText('Open note').onClick(() => this.openFile(note)));
      controls.addButton(button => button.setButtonText('Copy suggestion').onClick(() => {
        void navigator.clipboard.writeText(text(summary.suggestion)).then(() => new Notice('Suggestion copied.'));
      }));
    }
  }

  private async draft(id: string, again: boolean): Promise<void> {
    if (this.host.busy()) { new Notice('A Research Vault command is already running.'); return; }
    const result = await this.host.act('draftEdit', again ? { id, again: true } : { id });
    if (!result || typeof result.plan_token !== 'string') return;
    await this.reload();
    new EditDraftModal(this.app, result,
      () => { void this.run('applyEdit', { id, planToken: String(result.plan_token) }); },
      () => { void this.draft(id, true); }).open();
  }
}

function heading(kind: string, summary: RecordValue, path: string): string {
  if (kind === 'link') return `${text(summary.source)} → ${text(summary.target)} (${text(summary.relationship)})`;
  if (kind === 'revision' || kind === 'claim' || kind === 'removal') return text(summary.note) || path;
  if (kind === 'consolidation') return `Proposed ${text(summary.operation)}: ${Array.isArray(summary.members) ? summary.members.join(', ') : path}`;
  return path;
}

function describe(row: HTMLElement, kind: string, summary: RecordValue): void {
  const line = (label: string, value: unknown) => { if (text(value)) row.createEl('p', { text: `${label}: ${text(value)}` }); };
  if (kind === 'link') {
    line('Justification', summary.justification);
    if (isRecord(summary.new_concept)) line(`New concept "${text(summary.new_concept.title)}"`, summary.new_concept.body);
  } else if (kind === 'revision') {
    line('Reason', summary.reason); line('Suggestion', summary.suggestion);
    if (summary.editable !== true) row.createEl('p', { text: 'This is your own note: edit it yourself, then mark the revision done.', cls: 'setting-item-description' });
  } else if (kind === 'claim') {
    line('Draft title', summary.title);
    if (typeof summary.warnings === 'number' && summary.warnings) line('Verification warnings', String(summary.warnings));
  } else if (kind === 'consolidation') {
    if (isRecord(summary.canonical)) {
      line(`Merged concept "${text(summary.canonical.title)}" at ${text(summary.canonical.path)}`, summary.canonical.body);
      if (Array.isArray(summary.canonical.aliases) && summary.canonical.aliases.length) line('Aliases', summary.canonical.aliases.join(', '));
    }
    line('Explanation', summary.explanation); line('Distinctions', summary.distinctions);
  }
}

export class EditDraftModal extends Modal {
  constructor(app: App, private draft: RecordValue, private apply: () => void, private again: () => void) { super(app); }
  onOpen(): void {
    const el = this.contentEl;
    el.createEl('h2', { text: `Edit draft for ${text(this.draft.note)}` });
    el.createEl('p', { text: text(this.draft.explanation) });
    el.createEl('p', { text: text(this.draft.persistence), cls: 'setting-item-description' });
    el.createEl('pre', { text: redact(text(this.draft.diff)), cls: 'research-vault-diagnostic' });
    new Setting(el)
      .addButton(button => button.setButtonText('Close').onClick(() => this.close()))
      .addButton(button => button.setButtonText('Draft again').onClick(() => { this.close(); this.again(); }))
      .addButton(button => button.setButtonText('Apply edit').setCta().onClick(() => { this.close(); this.apply(); }));
  }
  onClose(): void { this.contentEl.empty(); }
}
