import { App, FileSystemAdapter, ItemView, Notice, Plugin, PluginSettingTab, Setting, TFile, WorkspaceLeaf } from 'obsidian';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { AgentSettingsModal } from './agent-settings';
import { ConfirmModal, DocumentPicker, Lead, LeadModal, MapModal, PreviewModal, StartOverModal, leadNote, noteName } from './dialogs';
import { keepScroll, section } from './dom';
import { Action, Runner, Selection, UpdateOptions } from './execution';
import { appearance } from './log/appearance';
import { LogStore } from './log/index';
import { LinkModal } from './log/link';
import { Connection, Status, kindOf } from './log/model';
import { LOG_VIEW, LogView } from './log/view';
import { ProjectSettingsModal } from './project-settings';
import { RecordValue, Snapshot, isRecord, redact, statusDetails } from './protocol';
import { REVIEW_VIEW, ReviewHost, ReviewsView } from './reviews';
import { ResearchSettings, defaultPython, loadSettings } from './settings';

export const VIEW_TYPE = 'research-vault-sidebar';
export const COMMANDS = {
  sidebar: 'Open sidebar', 'project-settings': 'Project Setup', 'agent-settings': 'Agent Settings',
  update: 'Update', 'update-background': 'Update in background', retry: 'Retry failed work', preview: 'Preview next update',
  reread: 'Read a document again', interrupt: 'Stop update', reviews: 'Open Reviews', log: 'Open Research Log',
  'show-in-log': 'Show this note in the Research Log', 'new-lead': 'New rumor', 'new-field': 'New field', 'new-topic': 'New topic',
  organize: 'Suggest fields and topics',
  status: 'Refresh status', doctor: 'Check setup', dashboard: 'Open Home', 'start-over': 'Start over',
} as const;
type CommandId = keyof typeof COMMANDS;
const HEADLINES: Record<string, string> = {
  needs_setup: 'Not set up yet', not_started: 'Ready for the first update', up_to_date: 'Up to date',
  completed_reviews_pending: 'Reviews are waiting', incomplete_resumable: 'The last update did not finish', failed: 'The last update failed',
};
const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

/** The step the user should take now. */
export function nextStep(state: Snapshot): 'setup' | 'update' | 'reviews' | 'log' | undefined {
  if (!state.vaultStatus) return undefined;
  if (state.vaultStatus === 'needs_setup') return 'setup';
  if (state.counts?.reviews) return 'reviews';
  return state.vaultStatus === 'up_to_date' ? 'log' : 'update';
}

export class ResearchView extends ItemView {
  private expanded = new Set<string>();
  constructor(leaf: WorkspaceLeaf, private plugin: ResearchVaultPlugin) { super(leaf); }
  getViewType(): string { return VIEW_TYPE; }
  getDisplayText(): string { return 'Research'; }
  getIcon(): string { return 'microscope'; }
  async onOpen(): Promise<void> { this.render(); }
  /** Redrawn on every throttled progress update: the panel keeps its place. */
  render(): void { keepScroll(this.contentEl, () => this.build()); }

  private build(): void {
    const el = this.contentEl, { plugin } = this, state = plugin.runner.snapshot, busy = plugin.runner.busy;
    el.empty(); el.addClass('research-vault-view');
    el.createEl('h2', { text: 'Research' });
    const headline = busy ? redact(state.stage) : state.status === 'failed' ? 'Something went wrong'
      : HEADLINES[state.vaultStatus ?? ''] ?? 'Status not loaded yet';
    el.createEl('p', { text: headline, cls: `research-vault-status status-${busy ? 'running' : state.status}` });
    if (busy) {
      if (state.processed !== undefined && state.remaining) {
        const bar = el.createEl('progress'); bar.max = state.processed + state.remaining; bar.value = state.processed;
        el.createEl('p', { text: `${state.processed} of ${plural(state.processed + state.remaining, 'document')} read` });
      }
      if (plugin.runner.canInterrupt) this.button(el, 'Stop', () => plugin.command('interrupt'), false);
    } else if (state.status === 'failed') {
      for (const line of state.diagnostics.slice(-3)) el.createEl('pre', { text: line, cls: 'research-vault-diagnostic' });
    } else if (state.nextStep) el.createEl('p', { text: state.nextStep });
    if (!busy && state.resumeInstructions && state.vaultStatus !== 'up_to_date') el.createEl('p', { text: state.resumeInstructions });
    if (state.backgroundStatus === 'running') el.createEl('p', { text: 'An update is running in the background. Press Refresh status to follow it.' });

    const next = nextStep(state), setUp = !!state.vaultStatus && state.vaultStatus !== 'needs_setup';
    const reviews = state.counts?.reviews ?? 0;
    const steps = el.createEl('ol', { cls: 'research-vault-steps' });
    const step = (name: string, text: string, label: string, id: CommandId, primary: boolean, disabled = busy) => {
      const row = steps.createEl('li');
      row.createEl('strong', { text: name }); row.createEl('p', { text, cls: 'setting-item-description' });
      this.button(row, label, () => plugin.command(id), disabled, primary);
    };
    step(`Project Setup${setUp ? ' ✓' : ''}`, 'Choose the Zotero collection and the papers to read; add your own works.', 'Project Setup', 'project-settings', next === 'setup');
    step('Agent Settings (optional)', 'Choose which models read and connect. The recommended ones work as they are.', 'Agent Settings', 'agent-settings', false);
    step('Update', 'Reads what is new, looks for connections and prepares drafts. No note changes.', 'Update', 'update', next === 'update', busy || !setUp);
    step(`Reviews${reviews ? ` (${reviews})` : ''}`, 'Keep, edit or drop each idea and link. Only this writes into notes.', 'Open Reviews', 'reviews', next === 'reviews', busy || !setUp);
    step('Research Log', 'Explore papers, concepts and rumors as a catalogue or a network.', 'Open Research Log', 'log', next === 'log', false);

    if (state.counts) {
      const { papers = 0, works = 0, concepts = 0, leads = 0, links = 0, waiting_links: waiting = 0 } = state.counts;
      el.createEl('p', { cls: 'setting-item-description', text: [plural(papers, 'paper'), plural(works, 'own work'), plural(concepts, 'concept'), plural(leads, 'rumor'),
        `${plural(links, 'link')}${waiting ? ` (${waiting} waiting for the other note)` : ''}`].join(' · ') });
    }
    if (state.problems.length) {
      el.createEl('h3', { text: 'Could not be read' });
      const list = el.createEl('ul');
      for (const row of state.problems) list.createEl('li', { text: `${row.label}: ${redact(row.error ?? 'unknown problem')}` });
      this.button(el, 'Retry failed work', () => plugin.command('retry'));
    }
    if (state.sourceChanged.length) {
      el.createEl('h3', { text: 'Source changed since it was read' });
      el.createEl('p', { text: 'The notes stay as they are. Reading again prepares a new draft for review.', cls: 'setting-item-description' });
      for (const row of state.sourceChanged) new Setting(el).setName(row.label).setDesc(row.title).addButton(button => button.setButtonText('Read again').setDisabled(busy).onClick(() => plugin.readAgain(row.id, row.label)));
    }
    const more = section(el, 'More', this.expanded).createDiv({ cls: 'research-vault-controls' });
    for (const id of ['preview', 'update-background', 'reread', 'new-lead', 'new-field', 'new-topic', 'organize', 'status', 'doctor', 'dashboard', 'start-over'] as const) {
      this.button(more, COMMANDS[id], () => plugin.command(id), busy && !['new-lead', 'new-field', 'new-topic', 'dashboard'].includes(id));
    }
    const details = section(el, 'Details', this.expanded);
    if (state.lastSuccess) details.createEl('p', { text: `Last complete update: ${new Date(state.lastSuccess).toLocaleString()}` });
    for (const [agent, usage] of Object.entries(state.usage ?? {})) {
      if (isRecord(usage)) details.createEl('p', { text: `${agent}: ${Number(usage.requests) || 0} requests, ${Number(usage.cache_hits) || 0} reused, ${Number(usage.failures) || 0} failed` });
    }
    for (const line of state.diagnostics) details.createEl('pre', { text: line, cls: 'research-vault-diagnostic' });
    details.createEl('pre', { text: state.logs.join('\n'), cls: 'research-vault-logs' });
  }

  private button(parent: HTMLElement, label: string, click: () => void, disabled = this.plugin.runner.busy, primary = false): void {
    const control = parent.createEl('button', { text: label, cls: primary ? 'mod-cta' : '' });
    control.disabled = disabled;
    control.addEventListener('click', click);
  }
}

export default class ResearchVaultPlugin extends Plugin {
  settings!: ResearchSettings;
  log!: LogStore;
  runner = new Runner(() => this.scheduleRender());
  private renderTimer?: ReturnType<typeof setTimeout>;
  private layoutHandled = false;

  async onload(): Promise<void> {
    this.settings = loadSettings(await this.loadData(), process.platform);
    const { vault, workspace } = this.app;
    this.log = new LogStore(this.app, `${this.manifest.dir ?? `${vault.configDir}/plugins/${this.manifest.id}`}/log-state.json`);
    this.log.restyle(this.settings.look);
    this.registerView(VIEW_TYPE, leaf => new ResearchView(leaf, this));
    this.registerView(REVIEW_VIEW, leaf => new ReviewsView(leaf, this.reviewHost()));
    this.registerView(LOG_VIEW, leaf => new LogView(leaf, this.log, {
      openNote: note => this.openNote(note), setStatus: (note, status) => { void this.setStatus(note, status); },
      newLead: () => this.newLead(), newField: () => this.newOnMap('field'), newTopic: () => this.newOnMap('topic'),
      addLink: (from, to) => new LinkModal(this.app, this.log.log, from, to, request => this.changeLink('addLink', { ...request })).open(),
      removeLink: connection => this.removeLink(connection),
    }));
    this.addSettingTab(new ResearchSettingTab(this.app, this));
    for (const id of Object.keys(COMMANDS) as CommandId[]) this.addCommand({ id, name: COMMANDS[id], callback: () => this.command(id) });
    if (this.settings.ribbon) {
      this.addRibbonIcon('microscope', 'Open Research sidebar', () => this.command('sidebar'));
      this.addRibbonIcon('waypoints', 'Open Research Log', () => this.command('log'));
    }
    this.registerEvent(vault.on('create', file => this.log.touched(file)));
    this.registerEvent(vault.on('modify', file => this.log.touched(file)));
    this.registerEvent(vault.on('delete', file => this.log.touched(file)));
    this.registerEvent(vault.on('rename', (file, old) => this.log.renamed(file, old)));
    workspace.onLayoutReady(() => { void this.ready().catch(error => {
      new Notice(`Research Vault startup: ${redact(String(error)).slice(0, 500)}`);
    }); });
  }

  async ready(): Promise<void> {
    if (this.runner.disposed || this.layoutHandled) return;
    this.layoutHandled = true;
    if (this.settings.openSidebar) await this.openSidebar();
    if (!this.runner.disposed && !this.runner.busy) await this.execute('status', true);
  }

  onunload(): void {
    this.runner.disposed = true;
    if (this.renderTimer) clearTimeout(this.renderTimer);
    void this.log.flush();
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

  /** Every button and command goes through here. */
  command(id: CommandId): void {
    // These work while Python is busy; the others need it for themselves.
    const free: Partial<Record<CommandId, () => void>> = {
      sidebar: () => { void this.openSidebar(); }, log: () => { void this.openLog(); }, 'show-in-log': () => this.showInLog(),
      'new-lead': () => this.newLead(), 'new-field': () => this.newOnMap('field'), 'new-topic': () => this.newOnMap('topic'), dashboard: () => this.openNote('Home.md'),
      interrupt: () => { void this.runner.interrupt().catch(error => new Notice(`Cannot stop the update: ${redact(String(error))}`)); },
    };
    const single: Partial<Record<CommandId, () => unknown>> = {
      'project-settings': () => this.openProjectSettings(), 'agent-settings': () => this.openAgentSettings(),
      update: () => this.update(), 'update-background': () => this.update({ background: true }), retry: () => this.update({ retry: true }),
      preview: () => this.preview(), reread: () => this.chooseDocument(), organize: () => this.organize(), reviews: () => this.openReviews(),
      status: () => this.execute('status'), doctor: () => this.checkSetup(), 'start-over': () => this.openStartOver(),
    };
    if (free[id]) { free[id]!(); return; }
    if (this.runner.busy) { new Notice('Wait for the running command to finish.'); return; }
    void single[id]?.();
  }

  // --- update ---------------------------------------------------------------------

  async update(options: UpdateOptions = {}): Promise<void> {
    const report = await this.execute('update', true, { update: options });
    if (this.runner.disposed || !report) return;
    if (options.background) { new Notice('The update runs in the background.'); return; }
    const read = Array.isArray(report.read) ? report.read.length : 0, pending = Number(report.pending_reviews) || 0;
    if (this.settings.notifications || this.runner.snapshot.status !== 'completed') {
      new Notice([
        this.runner.snapshot.status === 'completed' ? 'Update finished.' : this.runner.snapshot.status === 'incomplete' ? 'The update stopped early; finished work is kept.' : 'The update failed. See the Research sidebar.',
        read ? `${plural(read, 'document')} read.` : '', pending ? `${plural(pending, 'review')} waiting.` : '',
      ].filter(Boolean).join(' '));
    }
    const pane = this.reviewsPane();
    if (pane) await pane.reload();
  }

  async preview(): Promise<void> {
    const report = await this.execute('preview', true);
    if (report && !this.runner.disposed && this.runner.snapshot.status === 'completed') new PreviewModal(this.app, report, () => this.command('update')).open();
  }

  /** Looks again at where existing notes belong; the user decides in a review. */
  async organize(): Promise<void> {
    const report = await this.execute('organize', true);
    if (!report || this.runner.disposed || this.runner.snapshot.status !== 'completed') return;
    const changes = Number(report.changes) || 0;
    new Notice(changes ? `A new field or topics suggested for ${plural(changes, 'note')}. Decide in Reviews.` : 'Every note already has a fitting field and topics.');
    if (changes) await this.openReviews(); else await this.reviewsPane()?.reload();
  }

  async checkSetup(): Promise<void> {
    const report = await this.execute('doctor', true);
    if (!report || this.runner.disposed) return;
    const problems = [report.blocking_errors, report.warnings].flatMap(list => Array.isArray(list) ? list.map(String) : []);
    new Notice(problems.length ? `Setup check: ${redact(problems.join('\n')).slice(0, 800)}` : 'Everything needed is available.', problems.length ? 15000 : undefined);
  }

  chooseDocument(): void {
    const { documents, sourceChanged } = this.runner.snapshot;
    if (!documents.length) { new Notice('No paper or work has been read yet.'); return; }
    new DocumentPicker(this.app, documents, new Set(sourceChanged.map(row => row.id)), row => this.readAgain(row.id, row.label)).open();
  }

  readAgain(id: string, label: string): void {
    new ConfirmModal(this.app, `Read ${label} again?`,
      'An agent reads the current source and prepares a new draft. The note changes only if you approve that draft; its links are then looked for again.',
      'Read again', () => { void this.update({ reread: [id] }); }).open();
  }

  // --- reviews --------------------------------------------------------------------

  reviewHost(): ReviewHost {
    const completed = (result: RecordValue | undefined) => result && this.runner.snapshot.status === 'completed' && !this.runner.disposed ? result : undefined;
    return {
      busy: () => this.runner.busy,
      load: async () => completed(await this.execute('reviews', true)),
      decide: async decisions => completed(await this.withRequest('review-request', { decisions },
        id => this.execute('decide', true, { reviewRequestId: id }))),
      openNote: note => this.openNote(note),
      confirm: (title, message, label, proceed) => new ConfirmModal(this.app, title, message, label, proceed).open(),
    };
  }

  private reviewsPane(): ReviewsView | undefined {
    const view = this.app.workspace.getLeavesOfType(REVIEW_VIEW)[0]?.view;
    return view instanceof ReviewsView ? view : undefined;
  }

  async openReviews(): Promise<void> {
    await this.openPane(REVIEW_VIEW);
    await this.reviewsPane()?.reload();
  }

  // --- research log ---------------------------------------------------------------

  async openLog(): Promise<LogView | undefined> {
    const leaf = await this.openPane(LOG_VIEW);
    return leaf.view instanceof LogView ? leaf.view : undefined;
  }

  showInLog(): void {
    const file = this.app.workspace.getActiveFile();
    if (!file || !kindOf(file.path)) { new Notice('Open a paper, concept, field, topic or note of yours first.'); return; }
    void this.openLog().then(async view => { await view?.ready; view?.select(file.path); });
  }

  newLead(): void {
    const file = this.app.workspace.getActiveFile();
    const found = file && kindOf(file.path) ? `[[${file.path.replace(/\.md$/, '')}|${file.basename.replace(/[|\]]/g, ' ')}]]` : '';
    const notes = (kind: 'field' | 'topic') => this.app.vault.getMarkdownFiles().filter(item => kindOf(item.path) === kind)
      .map(item => ({ path: item.path, title: this.log.log.entries.get(item.path)?.title ?? item.basename }));
    new LeadModal(this.app, { field: notes('field'), topic: notes('topic') }, found, (lead: Lead) => { void this.createNote('Concepts', lead.name, leadNote(lead)); }).open();
  }

  private removeLink({ source, target, relation, idea }: Connection): void {
    const name = (path: string) => this.log.log.entries.get(path)?.label ?? path;
    new ConfirmModal(this.app, 'Remove this link?', `“${name(source)} ${relation} ${name(target)}” is taken out of the note ${source}. The agents will not propose it again.`, 'Remove link',
      () => { void this.changeLink('removeLink', { source, target, relation, ...(idea ? { idea } : {}) }); }).open();
  }

  /** Python writes links, also those of the user: all of them stand in the same lines and records. */
  private async changeLink(action: 'addLink' | 'removeLink', request: RecordValue): Promise<boolean> {
    try {
      const result = await this.withRequest('link-request', request, id => this.execute(action, true, { linkRequestId: id }));
      if (!result || this.runner.snapshot.status !== 'completed') return false;
      new Notice(action === 'addLink' ? 'Link added.' : 'Link removed.');
      await this.log.rebuild();
      return true;
    } catch (error) { new Notice(`Research Vault: ${redact(String(error)).slice(0, 300)}`); return false; }
  }

  newOnMap(kind: 'field' | 'topic'): void {
    new MapModal(this.app, kind, (name, about) => {
      void this.createNote(kind === 'field' ? 'Fields' : 'Topics', name, `---\nkind: ${kind}\n---\n# ${name.replace(/\s+/g, ' ').trim()}\n${about.trim() ? `\n${about.trim()}\n` : ''}`);
    }).open();
  }

  /** Adds a note of the user's; an existing one is opened, never replaced. */
  private async createNote(folder: string, title: string, text: string): Promise<void> {
    const { vault } = this.app, note = `${folder}/${noteName(title)}.md`;
    try {
      if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
      const existing = vault.getMarkdownFiles().find(file => file.path.toLowerCase() === note.toLowerCase());
      if (existing) { new Notice(`${existing.path} already exists.`); this.openNote(existing.path); return; }
      await vault.create(note, text);
      new Notice(`Added ${note}.`);
      // The log shows it at once when it is open; otherwise the note itself opens.
      const view = this.app.workspace.getLeavesOfType(LOG_VIEW)[0]?.view;
      if (view instanceof LogView) { await this.log.rebuild(); view.select(note); } else this.openNote(note);
    } catch (error) { new Notice(`Could not add the note: ${redact(String(error)).slice(0, 300)}`); }
  }

  private async setStatus(note: string, status: Status): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(note);
    if (!(file instanceof TFile)) return;
    try { await this.app.fileManager.processFrontMatter(file, (properties: Record<string, unknown>) => { properties.status = status; }); }
    catch (error) { new Notice(`Could not change the status: ${redact(String(error)).slice(0, 300)}`); }
  }

  // --- python ---------------------------------------------------------------------

  async execute(action: Action, quiet = false, selection?: Selection): Promise<RecordValue | undefined> {
    try {
      if (!(this.app.vault.adapter instanceof FileSystemAdapter)) throw new Error('Research Vault requires a local desktop filesystem vault.');
      const vault = this.app.vault.adapter.getBasePath(), { runner } = this;
      const settings = { ...this.settings };
      const result = await runner.run(vault, settings, process.platform, action, selection);
      if (action === 'status') { if (result && runner.snapshot.status !== 'failed') statusDetails(runner.snapshot, result); }
      else if (action === 'decide') {
        // The result already lists what is left, so the next decision need not wait for a status.
        if (runner.snapshot.counts && Array.isArray(result?.reviews)) runner.snapshot.counts.reviews = result.reviews.length;
        if (result) runner.snapshot.nextStep = undefined;
      } else if (['update', 'organize', 'reset', 'saveProjectSettings'].includes(action) && !runner.disposed) {
        // Python alone knows the state of the vault; a status must not hide how this command ended.
        const finished = { ...runner.snapshot };
        const status = await runner.run(vault, settings, process.platform, 'status').catch(() => undefined);
        if (status && runner.snapshot.status !== 'failed') statusDetails(finished, status);
        runner.snapshot = { ...finished, logs: runner.snapshot.logs };
      }
      this.scheduleRender();
      if (!runner.disposed && (runner.snapshot.status === 'failed' || (!quiet && this.settings.notifications))) {
        new Notice(runner.snapshot.status === 'failed'
          ? `Research Vault: ${(runner.snapshot.diagnostics.at(-1) ?? 'the command failed').slice(0, 400)}` : 'Research Vault: done.');
      }
      return result;
    } catch (error) {
      if (!this.runner.disposed) {
        this.scheduleRender();
        new Notice(`Research Vault: ${redact(String(error)).slice(0, 500)}`);
      }
      return undefined;
    }
  }

  /** Pass a JSON request to Python through a one-time file in .pipeline, never on the command line. */
  private async withRequest(prefix: string, request: RecordValue, run: (id: string) => Promise<RecordValue | undefined>): Promise<RecordValue | undefined> {
    if (this.runner.busy) throw new Error('Wait for the running command to finish.');
    if (!(this.app.vault.adapter instanceof FileSystemAdapter)) throw new Error('A local filesystem vault is required.');
    const directory = path.join(this.app.vault.adapter.getBasePath(), '.pipeline');
    await fs.mkdir(directory).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
    const info = await fs.lstat(directory);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('Requests require a local pipeline directory.');
    const id = randomBytes(16).toString('hex');
    const file = path.join(directory, `${prefix}-${id}.json`);
    await fs.writeFile(file, JSON.stringify(request), { flag: 'wx' });
    try { return await run(id); }
    finally { await fs.unlink(file).catch(() => undefined); }
  }

  async saveConfiguration(action: 'saveAgentSettings' | 'saveProjectSettings', request: RecordValue): Promise<RecordValue | undefined> {
    return this.withRequest('settings-request', request, async id => {
      const result = await this.execute(action, true, { settingsRequestId: id });
      return result && this.runner.snapshot.status === 'completed' ? result : undefined;
    });
  }

  // --- windows --------------------------------------------------------------------

  async openAgentSettings(): Promise<void> {
    const report = await this.execute('agentSettings', true);
    if (report && !this.runner.disposed) new AgentSettingsModal(this.app, report, request => this.saveConfiguration('saveAgentSettings', request), () => this.execute('agentSettings', true)).open();
  }

  async openProjectSettings(): Promise<void> {
    const report = await this.execute('projectSettings', true, { localSetup: true });
    if (!report || this.runner.snapshot.status !== 'completed' || this.runner.disposed) return;
    new ProjectSettingsModal(this.app, report,
      library => this.execute('projectSettings', true, { library }),
      collection => this.execute('projectSettings', true, { literature: collection }),
      request => this.saveConfiguration('saveProjectSettings', request)).open();
  }

  openStartOver(): void {
    new StartOverModal(this.app, keepCache => this.planStartOver(keepCache), (plan, keepCache) => {
      new Notice('Backing up, then deleting. This can take several minutes.');
      void this.execute('reset', true, { planToken: String(plan.plan_token), keepCache }).then(async result => {
        if (result && typeof result.backup === 'string') new Notice(`Ready to start over. Backup: ${redact(result.backup)}`);
        await this.reviewsPane()?.reload();
      });
    }).open();
  }

  /** Exactly what starting over would remove; nothing is deleted. */
  async planStartOver(keepCache: boolean): Promise<RecordValue | undefined> {
    const plan = await this.execute('resetPlan', true, { keepCache });
    return plan && this.runner.snapshot.status === 'completed' && !this.runner.disposed && typeof plan.plan_token === 'string' ? plan : undefined;
  }

  openNote(note: string): void {
    const file = this.app.vault.getAbstractFileByPath(note);
    if (!(file instanceof TFile)) { new Notice(`${note} is not in this vault.`); return; }
    const { workspace } = this.app, leaf = workspace.getMostRecentLeaf(workspace.rootSplit);
    // A note never takes the place of the pane it was opened from.
    const own = leaf && [REVIEW_VIEW, LOG_VIEW].includes(leaf.view.getViewType());
    void workspace.getLeaf(own ? 'tab' : false).openFile(file);
  }

  private async openPane(type: string): Promise<WorkspaceLeaf> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(type)[0];
    if (!leaf) {
      leaf = workspace.getLeaf('tab');
      await leaf.setViewState({ type, active: true });
    }
    await workspace.revealLeaf(leaf);
    return leaf;
  }

  async openSidebar(): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      if (!leaf) { new Notice('Cannot open the Research sidebar.'); return; }
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
  }

  async saveSettings(): Promise<void> { await this.saveData(this.settings); }
}

export class ResearchSettingTab extends PluginSettingTab {
  private unfolded = new Set<string>();
  constructor(app: App, private plugin: ResearchVaultPlugin) { super(app, plugin); }
  display(): void {
    const el = this.containerEl, { plugin } = this, { settings } = plugin; el.empty();
    for (const [name, description, id] of [
      ['Project Setup', 'The main question, the Zotero collection, the papers to read, your own works and OCR.', 'project-settings'],
      ['Agent Settings', 'Sign-in status, models and limits of each agent.', 'agent-settings'],
      ['Research sidebar', 'Setup, updates and reviews, step by step.', 'sidebar'],
    ] as const) {
      new Setting(el).setName(name).setDesc(description).addButton(button => button.setButtonText('Open').onClick(() => plugin.command(id)));
    }
    el.createEl('h3', { text: 'Research Log appearance' });
    const look = el.createDiv();
    // The topics are known once the notes are read.
    void plugin.log.load().then(() => {
      look.empty();
      appearance(look, {
        app: this.app, store: plugin.log, look: settings.look, open: this.unfolded,
        confirm: (title, message, label, proceed) => new ConfirmModal(this.app, title, message, label, proceed).open(),
        changed: () => { plugin.log.restyle(settings.look); void plugin.saveSettings(); },
      });
    });
    el.createEl('h3', { text: 'How Python runs' });
    new Setting(el).setName('Execution environment').setDesc('On Windows the tool normally runs inside WSL. The virtual environment must belong to the environment chosen here.')
      .addDropdown(dropdown => dropdown.addOption('native', 'Native').addOption('wsl', 'WSL')
        .setValue(settings.mode).onChange(async value => {
          settings.mode = value === 'wsl' ? 'wsl' : 'native';
          await plugin.saveSettings(); this.display();
        }));
    for (const [key, name, description, placeholder] of [
      ['distribution', 'WSL distribution', 'Blank uses your default distribution. Used only in WSL mode.', 'Default distribution'],
      ['python', 'Python executable', 'Blank uses the virtual environment of this vault. A path only, without arguments; in WSL a Linux path.', defaultPython(settings, process.platform)],
      ['script', 'Command script', 'Blank uses scripts/research.py.', 'scripts/research.py'],
    ] as const) {
      new Setting(el).setName(name).setDesc(description).addText(text => text.setPlaceholder(placeholder).setValue(settings[key]).onChange(async value => {
        settings[key] = value; await plugin.saveSettings();
      }));
    }
    el.createEl('h3', { text: 'Interface' });
    for (const [key, name, description] of [
      ['openSidebar', 'Open the sidebar at startup', ''],
      ['notifications', 'Show completion notifications', 'Errors are always reported.'],
      ['ribbon', 'Show ribbon icons', 'Reload this plugin to apply.'],
    ] as const) {
      new Setting(el).setName(name).setDesc(description).addToggle(toggle => toggle.setValue(settings[key]).onChange(async value => {
        settings[key] = value; await plugin.saveSettings();
      }));
    }
    new Setting(el).setName('Lines of output kept in the sidebar').setDesc('20 to 2000. Complete reports stay in .pipeline/logs.')
      .addText(text => text.setValue(String(settings.maxLogLines)).onChange(async value => {
        const max = Number(value);
        if (Number.isInteger(max) && max >= 20 && max <= 2000) { settings.maxLogLines = max; await plugin.saveSettings(); }
      }));
    new Setting(el).setName('Start over').setDesc('Deletes generated notes, reviews and stored state after a verified backup. Shows exactly what goes first.')
      .addButton(button => button.setButtonText('Start over').setWarning().onClick(() => plugin.command('start-over')));
  }
}
