import {
  App, FileSystemAdapter, ItemView, Modal, Notice, Plugin, PluginSettingTab,
  Setting, SuggestModal, TFile, WorkspaceLeaf,
} from 'obsidian';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { keepScroll } from './dom';
import { AgentSettingsEditor, AgentSettingsModal, AgentTimeoutModal, roles } from './agent-settings';
import { Action, OPERATIONS, Operation, ReviewSelection, RUNS, Runner, SyncOptions } from './execution';
import { ProjectSettingsModal } from './project-settings';
import { REVIEW_VIEW, ReviewCenterView, ReviewHost, TabId } from './review-center';
import { RecordValue, isRecord, outcome, redact, statusDetails } from './protocol';
import { ResearchSettings, defaultPython, loadSettings } from './settings';

export const VIEW_TYPE = 'research-vault-sidebar';
export const COMMANDS = [
  ['summarize', 'Research: Summarize'], ['links', 'Research: Find Concepts and Links'],
  ['tidy', 'Research: Tidy Vault'], ['resummarize', 'Research: Re-summarize a Document'],
  ['run-options', 'Research: Run Options'], ['apply', 'Research: Apply Reviews'],
  ['interrupt', 'Research: Interrupt'],
  ['status', 'Research: Status'], ['doctor', 'Research: Doctor'],
  ['dashboard', 'Research: Open Dashboard'], ['review-center', 'Research: Open Reviews'],
  ['reviews', 'Research: Find Review Note'],
  ['review-history', 'Research: Open Review History'],
  ['review-readiness', 'Research: Review Readiness'],
  ['agent-settings', 'Research: Agent Settings'],
  ['project-settings', 'Research: Project Setup'],
  ['start-over', 'Research: Start Over'],
] as const;

export const OPERATION_LABELS: Record<Operation, string> = {
  summarize: 'Summarize', links: 'Find concepts and links', tidy: 'Tidy vault',
};
// What a full run redoes, for its confirmation.
const FULL_RUN: Record<Operation, string> = {
  summarize: 'Every document is summarized again under the current settings. Each new summary is a draft for your review; your notes change only when you approve one.',
  links: 'Concept extraction and linking run again over every note, not only changed ones.',
  tidy: 'Revision suggestions are requested again for every note, even where they were already made.',
};

class RunOptionsModal extends Modal {
  constructor(app: App, private start: (options: SyncOptions) => void) { super(app); }
  onOpen(): void {
    const el = this.contentEl;
    const options: SyncOptions = { operation: 'summarize', full: false, dryRun: false, retry: false, background: false, provider: '' };
    el.createEl('h2', { text: 'Run options' });
    new Setting(el).setName('Operation').addDropdown(input => {
      for (const operation of OPERATIONS) input.addOption(operation, OPERATION_LABELS[operation]);
      input.setValue(options.operation).onChange(value => { options.operation = value as Operation; });
    });
    new Setting(el).setName('Redo everything').setDesc('Not only new or changed work. Can involve substantial LLM usage.')
      .addToggle(input => input.onChange(value => { options.full = value; }));
    new Setting(el).setName('Provider for this run').addDropdown(input => input
      .addOption('', 'Use each agent’s settings').addOption('codex', 'Codex').addOption('claude', 'Claude')
      .setValue(options.provider).onChange(value => { options.provider = value as SyncOptions['provider']; }));
    new Setting(el).setName('Retry unchanged failures').setDesc('Try tasks that reached their retry limit or have a persistent extraction limitation.')
      .addToggle(input => input.onChange(value => { options.retry = value; }));
    new Setting(el).setName('Dry run').setDesc('Show what would run, without inference or research writes.')
      .addToggle(input => input.onChange(value => { options.dryRun = value; }));
    new Setting(el).setName('Run in background').setDesc('Launch a detached run. Use Refresh Status or the dashboard to check its progress.')
      .addToggle(input => input.onChange(value => { options.background = value; }));
    new Setting(el.createDiv({ cls: 'research-vault-modal-footer' })).addButton(button => button.setButtonText('Run').setCta().onClick(() => {
      if (options.background && options.dryRun) {
        new Notice('Choose either Dry run or Run in background.'); return;
      }
      this.close(); this.start(options);
    }));
  }
  onClose(): void { this.contentEl.empty(); }
}

/** Generated literature and manuscript notes, those whose source changed first. */
class ResummarizePicker extends SuggestModal<{ id: string; path: string; changed: boolean }> {
  constructor(app: App, private changed: Set<string>, private choose: (id: string, path: string) => void) {
    super(app);
    this.setPlaceholder('Choose a literature or manuscript note to summarize again');
  }
  getSuggestions(query: string): { id: string; path: string; changed: boolean }[] {
    const active = this.app.workspace.getActiveFile()?.path;
    return this.app.vault.getMarkdownFiles()
      .filter(file => /^(Literature|My Work)\//.test(file.path) && file.path.toLowerCase().includes(query.toLowerCase()))
      .flatMap(file => {
        const identity: unknown = this.app.metadataCache.getFileCache(file)?.frontmatter?.id;
        const match = typeof identity === 'string' ? /^(?:zotero|work):([a-zA-Z0-9][a-zA-Z0-9_-]{0,79})$/.exec(identity) : null;
        return match ? [{ id: match[1], path: file.path, changed: this.changed.has(match[1]) }] : [];
      })
      .sort((a, b) => Number(b.path === active) - Number(a.path === active) || Number(b.changed) - Number(a.changed) || a.path.localeCompare(b.path));
  }
  renderSuggestion(value: { path: string; changed: boolean }, el: HTMLElement): void {
    el.createEl('div', { text: value.path });
    if (value.changed) el.createEl('small', { text: 'Source changed since its summary' });
  }
  onChooseSuggestion(value: { id: string; path: string }): void { this.choose(value.id, value.path); }
}

class ConfirmModal extends Modal {
  constructor(app: App, private title: string, private message: string, private proceed: () => void,
    private details?: (el: HTMLElement) => void, private confirmLabel = 'Continue') { super(app); }
  onOpen(): void {
    this.contentEl.createEl('h2', { text: this.title });
    this.contentEl.createEl('p', { text: this.message });
    this.details?.(this.contentEl);
    new Setting(this.contentEl.createDiv({ cls: 'research-vault-modal-footer' }))
      .addButton(button => button.setButtonText('Cancel').onClick(() => this.close()))
      .addButton(button => button.setButtonText(this.confirmLabel).setWarning().onClick(() => {
        this.close(); this.proceed();
      }));
  }
  onClose(): void { this.contentEl.empty(); }
}

/** Lists what a reset removes as soon as it opens; deletes only that plan, on confirmation. */
class StartOverModal extends Modal {
  private keepCache = false;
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
    el.createEl('p', { text: 'Removes everything synchronization produced: generated notes, reviews, review history and pipeline state, after a verified backup. The next Sync rebuilds everything from your sources.' });
    new Setting(el).setName('Keep cached agent outputs')
      .setDesc('Unchanged work is reused instead of paid for again. Leave off after a fix that should change every result.')
      .addToggle(toggle => toggle.setValue(keepCache).setDisabled(plan === undefined).onChange(value => {
        this.keepCache = value; void this.load();
      }));
    if (plan === undefined) el.createEl('p', { text: 'Checking what would be removed… On a large vault this can take a minute.' });
    else if (plan === null) el.createEl('p', { text: 'Could not list what would be removed. See the Research Vault panel for details.' });
    else StartOverModal.details(el, plan, keepCache);
    new Setting(el.createDiv({ cls: 'research-vault-modal-footer' }))
      .addButton(button => button.setButtonText('Cancel').onClick(() => this.close()))
      .addButton(button => button.setButtonText('Confirm').setWarning().setDisabled(!plan).onClick(() => {
        if (!plan) return;
        this.close(); this.proceed(plan, keepCache);
      }));
  }

  private static details(el: HTMLElement, plan: RecordValue, keepCache: boolean): void {
    const list = (value: unknown) => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
    const notes = list(plan.generated_notes), additions = list(plan.notes_with_your_additions), linked = list(plan.personal_notes_with_links);
    el.createEl('p', { text: `${String(plan.files)} files will be deleted: ${notes.length} generated notes, ${String(plan.review_files)} review files and ${String(plan.pipeline_files)} pipeline files (state, history${keepCache ? '' : ', cache'}). The next runs ${keepCache ? 'reuse cached agent outputs where the input is unchanged' : 'run every agent again'}.` });
    el.createEl('p', { text: 'Kept: your own notes, config.yaml, works.yaml, agent instructions, manuscript sources and Zotero. The status section of Home.md is cleared; your own sections of Home.md stay.' });
    el.createEl('p', { text: 'Every file is copied into a backup and checked before anything is deleted. With many files, or a vault on a Windows drive used from WSL, this can take several minutes; the Research Vault panel shows its progress.' });
    if (additions.length) {
      el.createEl('h3', { text: 'Generated notes you edited' });
      el.createEl('p', { text: 'Your additions in these notes are deleted with them; they stay in the backup.' });
      el.createEl('pre', { text: redact(additions.join('\n')), cls: 'research-vault-diagnostic' });
    }
    if (linked.length) {
      el.createEl('h3', { text: 'Your notes with approved links' });
      el.createEl('p', { text: 'Links that Python added to these notes are left in place and may point to notes that no longer exist.' });
      el.createEl('pre', { text: redact(linked.join('\n')), cls: 'research-vault-diagnostic' });
    }
    const details = el.createEl('details');
    details.createEl('summary', { text: 'Generated notes to delete' });
    details.createEl('pre', { text: redact(notes.join('\n')), cls: 'research-vault-diagnostic' });
  }
}

class ConceptComparisonModal extends Modal {
  constructor(app: App, private plugin: ResearchVaultPlugin, private catalog: RecordValue[]) { super(app); }
  onOpen(): void {
    const selected = new Set<string>();
    this.contentEl.createEl('h2', { text: 'Compare existing or proposed concepts' });
    this.contentEl.createEl('p', { text: 'Choose at least two concepts. This also supports differently named concepts that the name-based candidate search did not find.' });
    const list = this.contentEl.createDiv();
    // The actions stay in view below a long list.
    const footer = this.contentEl.createDiv({ cls: 'research-vault-modal-footer' });
    const count = footer.createEl('p', { text: 'No concepts selected.' });
    const counted = () => count.setText(selected.size ? `${selected.size} ${selected.size === 1 ? 'concept' : 'concepts'} selected.` : 'No concepts selected.');
    for (const member of this.catalog) {
      const row = list.createDiv();
      row.createEl('p', { text: String(member.path) });
      new Setting(row).addToggle(toggle => toggle.setValue(false).onChange(value => {
        if (value) selected.add(String(member.path)); else selected.delete(String(member.path));
        counted();
      }));
    }
    const enough = () => {
      if (selected.size >= 2) return true;
      new Notice('Select at least two concepts.'); return false;
    };
    new Setting(footer)
      .addButton(button => button.setButtonText('Merge').setCta().onClick(() => {
        if (!enough()) return;
        new ConfirmModal(this.app, 'Merge these concepts',
          'You decide that the selected concepts are one. The consolidation agent drafts the merged definition (one LLM call); the draft is a pending merge for you to inspect and apply.',
          () => { this.close(); void this.plugin.suggestConsolidation(undefined, [...selected], true); }, undefined, 'Draft merge').open();
      }))
      .addButton(button => button.setButtonText('Let the agent compare').onClick(() => {
        if (!enough()) return;
        new ConfirmModal(this.app, 'Prepare a consolidation suggestion',
          'The configured consolidation agent will compare the selected definitions and source notes. This uses inference and creates a pending review; it does not change the graph.',
          () => { this.close(); void this.plugin.suggestConsolidation(undefined, [...selected]); }).open();
      }));
  }
  onClose(): void { this.contentEl.empty(); }
}

class ReviewPicker extends SuggestModal<TFile> {
  constructor(app: App, private history = false) {
    super(app);
    this.setPlaceholder(history ? 'Find decided, superseded or resolved reviews' : 'Find pending links, claim drafts, removals or revisions');
  }
  getSuggestions(query: string): TFile[] {
    return this.app.vault.getMarkdownFiles()
      .filter(file => /^Reviews\/(Links|Removals|Revisions|Concepts)\//.test(file.path) && file.path.toLowerCase().includes(query.toLowerCase()))
      .filter(file => {
        const status: unknown = this.app.metadataCache.getFileCache(file)?.frontmatter?.status;
        const superseded: unknown = this.app.metadataCache.getFileCache(file)?.frontmatter?.superseded_by;
        const resolved = this.app.metadataCache.getFileCache(file)?.frontmatter?.resolved === 'already_represented';
        return this.history ? status === 'approved' || status === 'rejected' || typeof superseded === 'string' || resolved : (status === 'pending' || status === 'approved') && !superseded && !resolved;
      })
      .sort((a, b) => a.path.localeCompare(b.path));
  }
  getSuggestionText(file: TFile): string {
    const status: unknown = this.app.metadataCache.getFileCache(file)?.frontmatter?.status;
    if (this.app.metadataCache.getFileCache(file)?.frontmatter?.resolved === 'already_represented') return `${file.path} (already represented)`;
    if (this.app.metadataCache.getFileCache(file)?.frontmatter?.superseded_by) return `${file.path} (superseded)`;
    return `${file.path}${typeof status === 'string' ? ` (${status})` : ''}`;
  }
  renderSuggestion(file: TFile, el: HTMLElement): void { el.setText(this.getSuggestionText(file)); }
  onChooseSuggestion(file: TFile): void { void this.app.workspace.getLeaf(false).openFile(file); }
}

class HistoryPicker extends SuggestModal<RecordValue> {
  constructor(app: App, private plugin: ResearchVaultPlugin, private records: RecordValue[]) { super(app); this.setPlaceholder('Search archived review decisions'); }
  getSuggestions(query: string): RecordValue[] {
    return this.records.filter(record => `${record.path} ${record.decision} ${record.kind}`.toLowerCase().includes(query.toLowerCase()));
  }
  getSuggestionText(record: RecordValue): string { return `${record.path} (${record.decision}; ${record.outcome})`; }
  renderSuggestion(record: RecordValue, el: HTMLElement): void { el.setText(this.getSuggestionText(record)); }
  onChooseSuggestion(record: RecordValue): void { void this.plugin.openArchivedReview(String(record.id)); }
}

export class ResearchView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private plugin: ResearchVaultPlugin) { super(leaf); }
  getViewType(): string { return VIEW_TYPE; }
  getDisplayText(): string { return 'Research Vault'; }
  getIcon(): string { return 'microscope'; }
  async onOpen(): Promise<void> { this.render(); }
  /** Redrawn on every throttled progress update: the panel and its log keep their place. */
  render(): void { keepScroll(this.contentEl, () => this.build()); }
  private build(): void {
    const el = this.contentEl;
    // Preserve log scroll position during throttled progress redraws.
    const previous = el.querySelector('.research-vault-logs');
    const scroll = previous?.scrollTop ?? 0;
    const follow = !previous || previous.scrollHeight - previous.scrollTop - previous.clientHeight < 30;
    el.empty(); el.addClass('research-vault-view');
    el.createEl('h2', { text: 'Research Vault' });
    const state = this.plugin.runner.snapshot;
    const labels: Record<string, string> = { up_to_date: 'Up to date', completed_reviews_pending: 'Completed, reviews pending', completed_with_limitations: 'Completed with limitations', links_pending: 'Summaries done; concepts and links pending', incomplete_resumable: 'Incomplete, resumable', failed: 'Failed' };
    el.createEl('p', { text: `Status: ${state.status === 'failed' ? 'Failed' : labels[state.syncStatus ?? ''] ?? state.status}`, cls: `research-vault-status status-${state.status}` });
    el.createEl('p', { text: `Stage: ${redact(state.stage)}` });
    const stats = el.createEl('dl', { cls: 'research-vault-stats' });
    for (const [label, value] of [
      ['Documents processed', state.processed], ['Documents remaining', state.remaining],
      ['Failed documents', state.failed], ['Skipped documents', state.skipped],
      ['Cache hits', state.cacheHits], ['Pending conceptual links', state.pending?.link],
      ['Pending claim drafts', state.pending?.claim], ['Pending removals', state.pending?.removal],
      ['Pending revisions', state.pending?.revision], ['Last successful run', state.lastSuccess],
      ['Latest background run', state.backgroundStatus],
      ['Pending concept decisions', state.pending?.consolidation],
    ]) {
      stats.createEl('dt', { text: String(label) });
      stats.createEl('dd', { text: typeof value === 'number' || typeof value === 'string' ? redact(String(value)) : 'Not reported' });
    }
    if (state.resumeInstructions) el.createEl('p', { text: state.resumeInstructions });
    if (state.taskCounts) el.createEl('p', { text: `Tasks in the last run: ${Object.entries(state.taskCounts).map(([name, count]) => `${name}: ${count}`).join(' · ')}` });
    if (state.agentUsage && Object.keys(state.agentUsage).length) {
      el.createEl('h3', { text: 'Inference usage by agent' });
      for (const [agent, usage] of Object.entries(state.agentUsage)) {
        if (isRecord(usage)) el.createEl('p', { text: `${agent}: ${usage.requests ?? 0} requests, ${usage.cache_hits ?? 0} cache hits, ${usage.failures ?? 0} failures, ${usage.deferred ?? 0} deferred. Tokens: ${JSON.stringify(usage.tokens ?? {})}` });
      }
    }
    const group = (label: string) => {
      el.createEl('h3', { text: label });
      return el.createDiv({ cls: 'research-vault-controls' });
    };
    const button = (parent: HTMLElement, label: string, click: () => void, disabled = this.plugin.runner.busy) => {
      const control = parent.createEl('button', { text: label });
      control.disabled = disabled;
      control.addEventListener('click', click);
    };
    const controls = group('Work');
    for (const operation of OPERATIONS) button(controls, OPERATION_LABELS[operation], () => this.plugin.request(operation));
    button(controls, 'Re-summarize…', () => this.plugin.openResummarize());
    for (const role of state.timeoutAgents ?? []) {
      if (roles.includes(role)) button(controls, `Adjust ${role} timeout`, () => { void this.plugin.openAgentTimeout(role); });
    }
    button(controls, 'Run Options', () => this.plugin.openRunOptions());
    const stop = controls.createEl('button', { text: 'Interrupt' });
    stop.disabled = !this.plugin.runner.canInterrupt;
    stop.addEventListener('click', () => { void this.interrupt(); });
    const steps = el.createEl('ul', { cls: 'setting-item-description' });
    for (const step of [
      'Summarize: summarizes documents that have no summary yet. Each one waits in Reviews if review is on in Project Setup. Existing summaries are yours to edit; they are never overwritten.',
      'Find concepts and links: extracts concepts and proposes links between the notes in the vault, only for notes that changed.',
      'Tidy vault: suggests revisions of existing notes and compares overlapping concepts.',
    ]) steps.createEl('li', { text: step });
    if (state.sourceChanged?.length) {
      el.createEl('p', { text: `Sources changed since their summary: ${state.sourceChanged.map(item => item.title).join('; ')}. Use Re-summarize… to draft a new summary.` });
    }
    const reviews = group('Reviews');
    button(reviews, 'Open Reviews', () => { void this.plugin.openReviewCenter(); });
    button(reviews, 'Find Review Note', () => { void this.plugin.openReviews(); }, false);
    button(reviews, 'Review History', () => { void this.plugin.openReviews(true); });
    const setup = group('Setup and diagnostics');
    button(setup, 'Project Setup', () => { void this.plugin.openProjectSettings(); });
    button(setup, 'Agent Settings', () => { void this.plugin.openAgentSettings(); });
    button(setup, 'Doctor', () => this.plugin.request('doctor'));
    button(setup, 'Refresh Status', () => this.plugin.request('status'));
    button(setup, 'Open Dashboard', () => { void this.plugin.openDashboard(); }, false);
    el.createEl('h3', { text: 'Warnings and errors' });
    if (!state.diagnostics.length) el.createEl('p', { text: 'No diagnostics reported for this command.' });
    for (const diagnostic of state.diagnostics) el.createEl('pre', { text: diagnostic, cls: 'research-vault-diagnostic' });
    el.createEl('h3', { text: 'Recent output' });
    const logs = el.createEl('pre', { text: state.logs.join('\n'), cls: 'research-vault-logs' });
    logs.scrollTop = follow ? logs.scrollHeight : scroll;
    el.createEl('p', { text: 'Full reports: .pipeline/logs. Review decisions are edited in review notes and validated by Python.', cls: 'setting-item-description' });
  }
  private async interrupt(): Promise<void> {
    try { await this.plugin.runner.interrupt(); }
    catch (error) { new Notice(`Cannot interrupt synchronization: ${redact(String(error))}`); }
  }
}

export default class ResearchVaultPlugin extends Plugin {
  settings!: ResearchSettings;
  runner = new Runner(() => this.scheduleRender());
  private renderTimer?: ReturnType<typeof setTimeout>;
  private layoutHandled = false;

  async onload(): Promise<void> {
    this.settings = loadSettings(await this.loadData(), process.platform);
    this.registerView(VIEW_TYPE, leaf => new ResearchView(leaf, this));
    this.registerView(REVIEW_VIEW, leaf => new ReviewCenterView(leaf, this.reviewHost()));
    this.addSettingTab(new ResearchSettingTab(this.app, this));
    for (const [id, name] of COMMANDS) {
      this.addCommand({ id, name, callback: () => {
        if (id === 'dashboard') void this.openDashboard();
        else if (id === 'reviews') this.openReviews();
        else if (id === 'review-center') void this.openReviewCenter();
        else if (id === 'review-history') this.openReviews(true);
        else if (id === 'agent-settings') void this.openAgentSettings();
        else if (id === 'project-settings') void this.openProjectSettings();
        else if (id === 'run-options') this.openRunOptions();
        else if (id === 'resummarize') this.openResummarize();
        else if (id === 'start-over') this.openStartOver();
        else if (id === 'review-readiness') void this.previewReviews();
        else if (id === 'interrupt') void this.runner.interrupt().catch(error => new Notice(`Cannot interrupt synchronization: ${redact(String(error))}`));
        else this.request(id);
      } });
    }
    if (this.settings.ribbon) this.addRibbonIcon('microscope', 'Open Research Vault', () => { void this.openSidebar(); });
    this.app.workspace.onLayoutReady(() => { void this.ready().catch(error => {
      new Notice(`Research Vault startup: ${redact(String(error)).slice(0, 500)}`);
    }); });
  }

  async ready(): Promise<void> {
    if (this.runner.disposed || this.layoutHandled) return;
    this.layoutHandled = true;
    if (this.settings.openSidebar) await this.openSidebar();
    if (this.runner.disposed || this.runner.busy) return;
    await this.execute(this.settings.startupSync ? 'startup' : 'status', true);
  }

  onunload(): void {
    this.runner.disposed = true;
    if (this.renderTimer) clearTimeout(this.renderTimer);
    // Do not kill Python mid-transaction or leave only a killed WSL launcher.
    // An already launched finite run finishes under Python's lock and checkpoints.
  }

  private scheduleRender(): void {
    if (this.runner.disposed || this.renderTimer) return;
    this.renderTimer = setTimeout(() => {
      this.renderTimer = undefined;
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        if (leaf.view instanceof ResearchView) leaf.view.render();
      }
    }, 100);
  }

  request(action: Action): void {
    if (this.runner.busy) { new Notice('A Research Vault command is already running.'); return; }
    if (action === 'apply') { void this.previewReviews(); return; }
    void this.execute(action);
  }

  openRunOptions(): void {
    new RunOptionsModal(this.app, options => this.runSync(options)).open();
  }

  runSync(options: SyncOptions): void {
    if (this.runner.busy) { new Notice('A Research Vault command is already running.'); return; }
    const start = () => { void this.execute('run', false, { syncOptions: options }); };
    if (options.full && !options.dryRun) {
      new ConfirmModal(this.app, `${OPERATION_LABELS[options.operation]}: redo everything`,
        `${FULL_RUN[options.operation]} This can involve substantial LLM usage. Continue?`, start).open();
    } else start();
  }

  /** Draft a new summary of one document, for review; its note changes only on approval. */
  openResummarize(): void {
    if (this.runner.busy) { new Notice('A Research Vault command is already running.'); return; }
    const changed = new Set((this.runner.snapshot.sourceChanged ?? []).map(item => item.key));
    new ResummarizePicker(this.app, changed, (id, notePath) => {
      new ConfirmModal(this.app, 'Summarize again',
        `${notePath} gets a new summary from its current source (one LLM request or more). The new summary is a draft in Reviews; your note, including your edits, changes only if you approve it.`,
        () => { void this.execute('summarize', false, { resummarize: [id] }); }, undefined, 'Summarize again').open();
    }).open();
  }

  async openReviewCenter(tab?: TabId): Promise<void> {
    if (this.runner.busy) { new Notice('A Research Vault command is already running.'); return; }
    const report = await this.execute('readiness', true);
    if (!report || this.runner.snapshot.status !== 'completed' || this.runner.disposed) return;
    (await this.reviewPane())?.show(report, tab);
  }

  /** The reviews pane: an existing one, or a new one split off to the right of the
   * most recent note, next to the right sidebar, so the note stays open beside it. */
  async reviewPane(): Promise<ReviewCenterView | undefined> {
    const workspace = this.app.workspace;
    let leaf = workspace.getLeavesOfType(REVIEW_VIEW)[0];
    if (!leaf) {
      const note = workspace.getMostRecentLeaf(workspace.rootSplit);
      leaf = note ? workspace.createLeafBySplit(note, 'vertical') : workspace.getLeaf(true);
      await leaf.setViewState({ type: REVIEW_VIEW, active: true });
    }
    await workspace.revealLeaf(leaf);
    if (leaf.view instanceof ReviewCenterView) return leaf.view;
    new Notice('Cannot open the Research Vault reviews pane.');
    return undefined;
  }

  reviewHost(): ReviewHost {
    const completed = (result: RecordValue | undefined) => result && this.runner.snapshot.status === 'completed' && !this.runner.disposed ? result : undefined;
    return {
      busy: () => this.runner.busy,
      load: async () => completed(await this.execute('readiness', true)),
      submit: async request => completed(await this.withRequest('review-request', request,
        id => this.execute('batch', true, { reviewRequestId: id }))),
      applyPreview: (preview, done) => this.confirmApply(preview, done),
      compare: catalog => new ConceptComparisonModal(this.app, this, catalog).open(),
      confirm: (title, message, proceed, label) => new ConfirmModal(this.app, title, message, proceed, undefined, label).open(),
      // Pending counts in the sidebar follow decisions made in the pane.
      closed: () => { if (!this.runner.busy && !this.runner.disposed) void this.execute('status', true); },
    };
  }

  async previewReviews(proposalIds?: string[], after?: () => void): Promise<void> {
    if (!proposalIds) { await this.openReviewCenter(); return; }
    const preview = await this.execute('preview', true, { proposalIds });
    if (!preview || this.runner.snapshot.status !== 'completed' || this.runner.disposed) return;
    this.confirmApply(preview, after, proposalIds);
  }

  /** Show every file an approval changes; apply exactly that preview on confirmation. */
  confirmApply(preview: RecordValue, after?: () => void, expected?: string[]): void {
    const proposalIds = Array.isArray(preview.selected_ids) ? preview.selected_ids.filter((id): id is string => typeof id === 'string') : [];
    if (preview.can_apply !== true || typeof preview.plan_token !== 'string' || !proposalIds.length ||
        (expected && (proposalIds.length !== expected.length || proposalIds.some(id => !expected.includes(id))))) {
      new Notice('Selected reviews are no longer ready. Reopen Reviews.'); return;
    }
    const readinessItems = isRecord(preview.readiness) && Array.isArray(preview.readiness.items) ? preview.readiness.items.filter(isRecord) : [];
    const { changes, diffs, impact_previews: impacts } = preview;
    if (!Array.isArray(changes) || !isRecord(diffs) ||
        changes.some(file => typeof file !== 'string' || typeof diffs[file] !== 'string') ||
        (preview.destructive === true && (!Array.isArray(impacts) || !impacts.length))) {
      new Notice('The approval preview is incomplete. Reopen Reviews before applying.');
      return;
    }
    const reviewPaths = readinessItems.filter(item => proposalIds.includes(String(item.id))).map(item => String(item.path));
    new ConfirmModal(this.app, 'Apply approved reviews',
      'Expand any file below to inspect its full diff. Only these approvals are applied. If the preview changes, review it again.',
      () => { void this.execute('apply', false, { proposalIds, planToken: String(preview.plan_token) }).then(() => after?.()); },
      el => {
        el.createEl('p', { text: `${proposalIds.length} approved reviews. ${changes.length} files affected.` });
        if (Array.isArray(preview.skipped) && preview.skipped.length) {
          el.createEl('p', { text: `${preview.skipped.length} other approvals remain unapplied.` });
        }
        const panel = el.createDiv({ cls: 'research-vault-review-preview' });
        if (reviewPaths.length) {
          const reviews = panel.createEl('details');
          reviews.createEl('summary', { text: 'Selected review notes' });
          reviews.createEl('pre', { text: redact(reviewPaths.join('\n')), cls: 'research-vault-diagnostic' });
        }
        if (preview.destructive === true) {
          panel.createEl('h3', { text: 'Includes deletion' });
          panel.createEl('p', { text: 'Deletion requires current impact checks, a clean Git tree and a recoverable backup.' });
          panel.createEl('pre', { text: redact(JSON.stringify(impacts, null, 2)), cls: 'research-vault-diagnostic' });
        }
        for (const file of changes) {
          const section = panel.createEl('details');
          section.createEl('summary', { text: redact(file) });
          section.createEl('pre', { text: redact(String(diffs[file])), cls: 'research-vault-diagnostic' });
        }
      }, 'Apply selected reviews').open();
  }

  openStartOver(): void {
    if (this.runner.busy) { new Notice('A Research Vault command is already running.'); return; }
    new StartOverModal(this.app, keepCache => this.planStartOver(keepCache), (plan, keepCache) => {
      new Notice('Starting over: backing up, then deleting. This can take several minutes.');
      void this.execute('reset', false, { planToken: String(plan.plan_token), ...(keepCache ? { keepCache } : {}) }).then(result => {
        if (result && typeof result.backup === 'string') new Notice(`Research Vault reset. Backup: ${redact(result.backup)}`);
      });
    }).open();
  }

  /** Exactly what a reset would remove; nothing is deleted. */
  async planStartOver(keepCache: boolean): Promise<RecordValue | undefined> {
    const plan = await this.execute('resetPlan', true, keepCache ? { keepCache } : undefined);
    if (!plan || this.runner.snapshot.status !== 'completed' || this.runner.disposed || typeof plan.plan_token !== 'string') return undefined;
    return plan;
  }

  async refreshReview(id: string): Promise<void> {
    const result = await this.execute('refresh', false, { id });
    if (result?.outcome === 'concept_comparison_needed') {
      if (typeof result.message === 'string') new Notice(result.message);
      await this.openReviewCenter('concepts'); return;
    }
    if (result && (result.outcome === 'already_represented' || result.outcome === 'already_closed') && typeof result.message === 'string') new Notice(result.message);
    const file = result && typeof result.path === 'string' ? this.app.vault.getAbstractFileByPath(result.path) : undefined;
    if (file instanceof TFile) await this.app.workspace.getLeaf(false).openFile(file);
  }

  async suggestConsolidation(id?: string, memberPaths?: string[], merge = false): Promise<void> {
    const selection = memberPaths ? { memberPaths } : { id };
    const result = await this.execute('consolidate', false, merge ? { ...selection, merge } : selection);
    // The proposal is decided in the Concepts tab, next to the concepts it affects.
    if (result && this.runner.snapshot.status === 'completed') await this.openReviewCenter('concepts');
  }

  async execute(action: Action, quiet = false, selection?: ReviewSelection): Promise<RecordValue | undefined> {
    try {
      if (!(this.app.vault.adapter instanceof FileSystemAdapter)) throw new Error('Research Vault requires a local desktop filesystem vault.');
      const vault = this.app.vault.adapter.getBasePath();
      const settings = { ...this.settings };
      const result = await this.runner.run(vault, settings, process.platform, action, selection);
      if (action === 'status' && result && this.runner.snapshot.status !== 'failed') {
        statusDetails(this.runner.snapshot, result);
        if (isRecord(result.last_report)) this.runner.snapshot.status = outcome(0, result.last_report);
        else this.runner.snapshot.status = 'idle';
        if (result.status === 'needs_setup') this.runner.snapshot.stage = 'Project setup required';
      } else if ([...RUNS, 'apply', 'refresh', 'consolidate', 'reset'].includes(action) && !selection?.syncOptions?.dryRun && !selection?.syncOptions?.background && !this.runner.disposed) {
        // Ask Python for authoritative pending counts and last_success; never read
        // or interpret state.json/review approval rules in TypeScript.
        const finished = { ...this.runner.snapshot };
        try {
          const status = await this.runner.run(vault, settings, process.platform, 'status');
          if (status && this.runner.snapshot.status !== 'failed') {
            const stage = finished.stage;
            statusDetails(finished, status);
            if (finished.status === 'failed') finished.stage = stage;
          } else this.runner.log('Status refresh failed; see recent output.', settings.maxLogLines);
          // A status query must not mask a failed/incomplete synchronization.
          this.runner.snapshot = { ...finished, logs: this.runner.snapshot.logs };
        } catch (error) {
          this.runner.snapshot = { ...finished, logs: this.runner.snapshot.logs };
          this.runner.log(`Could not refresh status: ${String(error)}`, this.settings.maxLogLines);
        }
      }
      this.scheduleRender();
      if (!this.runner.disposed && (this.runner.snapshot.status === 'failed' || (this.settings.notifications && (!quiet || action === 'startup')))) {
        new Notice(selection?.syncOptions?.background && this.runner.snapshot.status === 'completed'
          ? 'Research Vault background run launched. Use Refresh Status to check it.'
          : `Research Vault ${OPERATION_LABELS[(selection?.syncOptions?.operation ?? action) as Operation] ?? action}: ${this.runner.snapshot.status}. See the sidebar for details.`);
      }
      return result;
    } catch (error) {
      if (!this.runner.disposed) {
        if (!this.runner.busy) this.runner.snapshot.diagnostics = [redact(String(error))];
        this.scheduleRender();
        new Notice(`Research Vault: ${redact(String(error)).slice(0, 500)}`);
      }
      return undefined;
    }
  }

  async openSidebar(): Promise<void> {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      const right = this.app.workspace.getRightLeaf(false);
      if (!right) { new Notice('Cannot open Research Vault sidebar.'); return; }
      leaf = right;
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
  }

  async openDashboard(): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath('Home.md');
    if (file instanceof TFile) await this.app.workspace.getLeaf(false).openFile(file);
    else new Notice('Home.md is missing from this vault.');
  }
  async openReviews(history = false): Promise<void> {
    if (!history) { new ReviewPicker(this.app).open(); return; }
    const result = await this.execute('history', true);
    if (result && Array.isArray(result.history) && !this.runner.disposed) new HistoryPicker(this.app, this, result.history.filter(isRecord)).open();
  }
  async openArchivedReview(id: string): Promise<void> {
    const result = await this.execute('history', true, { id });
    if (!result || typeof result.markdown !== 'string' || this.runner.disposed) return;
    const modal = new Modal(this.app);
    modal.contentEl.createEl('h2', { text: 'Archived review' });
    // Hidden .pipeline files are not indexed by Obsidian. Python validates and
    // supplies the exact archived payload without adding review graph edges.
    modal.contentEl.createEl('pre', { text: result.markdown, cls: 'research-vault-diagnostic' });
    modal.contentEl.createEl('pre', { text: JSON.stringify(result.record, null, 2), cls: 'research-vault-diagnostic' });
    modal.open();
  }
  async openAgentSettings(): Promise<void> {
    const report = await this.execute('agentSettings', true);
    if (report && !this.runner.disposed) new AgentSettingsModal(this.app, report, request => this.saveAgentConfiguration(request), () => this.execute('agentSettings', true)).open();
  }
  async openAgentTimeout(role: string): Promise<void> {
    const report = await this.execute('agentSettings', true);
    if (report && this.runner.snapshot.status === 'completed' && !this.runner.disposed) {
      new AgentTimeoutModal(this.app, role, report, request => this.saveAgentConfiguration(request)).open();
    }
  }
  async saveAgentConfiguration(request: RecordValue): Promise<RecordValue | undefined> {
    return this.saveConfiguration('saveAgentSettings', request);
  }
  async openProjectSettings(): Promise<void> {
    const report = await this.execute('projectSettings', true, { localSetup: true });
    if (!report || this.runner.snapshot.status !== 'completed' || this.runner.disposed) return;
    new ProjectSettingsModal(this.app, report,
      library => this.execute('projectSettings', true, { library }),
      request => this.saveConfiguration('saveProjectSettings', request),
      () => this.execute('projectSettings', true, { literature: true })).open();
  }
  /** Pass a JSON request to Python through a one-time file in .pipeline, never on the command line. */
  private async withRequest(prefix: string, request: RecordValue, run: (id: string) => Promise<RecordValue | undefined>): Promise<RecordValue | undefined> {
    if (this.runner.busy) throw new Error('Wait for the current command to finish.');
    if (!(this.app.vault.adapter instanceof FileSystemAdapter)) throw new Error('A local filesystem vault is required.');
    const root = this.app.vault.adapter.getBasePath();
    const directory = path.join(root, '.pipeline');
    await fs.mkdir(directory).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
    const info = await fs.lstat(directory);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('Requests require a local pipeline directory.');
    const id = randomBytes(16).toString('hex');
    const file = path.join(directory, `${prefix}-${id}.json`);
    await fs.writeFile(file, JSON.stringify(request), { flag: 'wx' });
    try { return await run(id); }
    finally { await fs.unlink(file).catch(() => undefined); }
  }
  private async saveConfiguration(action: 'saveAgentSettings' | 'saveProjectSettings', request: RecordValue): Promise<RecordValue | undefined> {
    return this.withRequest('settings-request', request, async id => {
      const result = await this.execute(action, false, { settingsRequestId: id });
      if (!result && this.runner.snapshot.status === 'failed') {
        throw new Error(this.runner.snapshot.diagnostics.at(-1) || 'Could not save settings. See the sidebar.');
      }
      return result && this.runner.snapshot.status === 'completed' ? result : undefined;
    });
  }
  async saveSettings(): Promise<void> { await this.saveData(this.settings); }
}

export class ResearchSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: ResearchVaultPlugin) { super(app, plugin); }
  display(): void {
    const el = this.containerEl; el.empty();
    el.createEl('h2', { text: 'Research Vault' });
    new Setting(el).setName('Zotero collection and personal works').setDesc('Choose a verified collection, register manuscripts, PDFs and their source folders, and pick literature that gets only a quick summary.')
      .addButton(button => button.setButtonText('Project setup').onClick(() => this.plugin.openProjectSettings()));
    const agents = el.createDiv();
    new Setting(agents).setName('Agent-specific models and reasoning').setDesc('Check CLI login status, then select provider, model and intensity for each agent here.').addButton(button => button.setButtonText('Load agent settings').onClick(async () => {
      button.setDisabled(true);
      try {
        const report = await this.plugin.execute('agentSettings', true);
        if (report && !this.plugin.runner.disposed) new AgentSettingsEditor(agents, report, request => this.plugin.saveAgentConfiguration(request), () => this.plugin.execute('agentSettings', true));
      } finally { button.setDisabled(false); }
    }));
    new Setting(el).setName('Start over').setDesc('Delete generated notes, reviews and pipeline state after a verified backup, then rebuild with Summarize. Shows exactly what goes first.')
      .addButton(button => button.setButtonText('Start over').setWarning().onClick(() => this.plugin.openStartOver()));
    el.createEl('h3', { text: 'Execution and interface' });
    const settings = this.plugin.settings;
    new Setting(el).setName('Execution environment').setDesc('Windows defaults to WSL; Linux defaults to Native. The virtual environment must match the selected environment.')
      .addDropdown(dropdown => dropdown.addOption('native', 'Native').addOption('wsl', 'WSL')
        .setValue(settings.mode).onChange(async value => {
          settings.mode = value === 'wsl' ? 'wsl' : 'native';
          await this.plugin.saveSettings(); this.display();
        }));
    for (const [key, name, description, placeholder] of [
      ['distribution', 'WSL distribution', 'Blank uses your default distribution. Used only in WSL mode.', 'Default distribution'],
      ['python', 'Python executable path', 'Blank uses the project virtual environment. A path only, without arguments; in WSL use a Linux path.', defaultPython(settings, process.platform)],
      ['script', 'Custom CLI script path', 'Blank uses scripts/research.py. Custom scripts must support the same CLI, including --vault.', 'scripts/research.py'],
    ] as const) {
      new Setting(el).setName(name).setDesc(description).addText(text => text.setPlaceholder(placeholder).setValue(settings[key]).onChange(async value => {
        settings[key] = value; await this.plugin.saveSettings();
      }));
    }
    for (const [key, name, description] of [
      ['startupSync', 'Summarize at startup', 'Opt in to a bounded Summarize of new documents once the workspace is ready. Never finds concepts or links, and never redoes summaries.'],
      ['openSidebar', 'Open sidebar automatically', 'Open the Research Vault sidebar after the workspace is ready.'],
      ['notifications', 'Show completion notifications', 'Errors are always reported.'],
      ['ribbon', 'Show ribbon icon', 'Reload this plugin to apply this setting.'],
    ] as const) {
      new Setting(el).setName(name).setDesc(description).addToggle(toggle => toggle.setValue(settings[key]).onChange(async value => {
        settings[key] = value; await this.plugin.saveSettings();
      }));
    }
    new Setting(el).setName('Maximum displayed log lines').setDesc('20–2000 lines. Long lines and final reports are also bounded; full pipeline reports remain on disk.')
      .addText(text => text.setValue(String(settings.maxLogLines)).onChange(async value => {
        const max = Number(value);
        if (Number.isInteger(max) && max >= 20 && max <= 2000) {
          settings.maxLogLines = max; await this.plugin.saveSettings();
        }
      }));
    new Setting(el).setName('Research Vault sidebar').addButton(button => button.setButtonText('Open sidebar').onClick(() => { void this.plugin.openSidebar(); }));
  }
}
