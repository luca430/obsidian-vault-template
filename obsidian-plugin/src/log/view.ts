import { Component, ItemView, WorkspaceLeaf, setIcon } from 'obsidian';
import { keepScroll } from '../dom';
import { catalogue } from './catalogue';
import { LogState, LogStore } from './index';
import { Edge, Filters, Group, KINDS, STATUSES, Sort, Status, matching } from './model';
import { Network } from './network';
import { entryPanel, edgePanel, PanelHost } from './panel';

export const LOG_VIEW = 'research-vault-log';
export interface LogHost {
  openNote(path: string): void;
  setStatus(path: string, status: Status): void;
  newLead(): void;
  newQuestion(): void;
  confirm(title: string, message: string, label: string, proceed: () => void): void;
}

/** The Research Log: one selection and one set of filters behind two ways of looking. */
export class LogView extends ItemView {
  private main?: HTMLElement;
  private side?: HTMLElement;
  private count?: HTMLElement;
  private network?: Network;
  private edge?: string;
  // Formulas and embeds rendered in the panel, released when it shows something else.
  private rendered?: Component;
  private stop?: () => void;
  private closed = false;

  constructor(leaf: WorkspaceLeaf, private store: LogStore, private host: LogHost) { super(leaf); }
  getViewType(): string { return LOG_VIEW; }
  getDisplayText(): string { return 'Research Log'; }
  getIcon(): string { return 'waypoints'; }

  /** Resolves when the entries are shown; before that a selection would be lost. */
  readonly ready = new Promise<void>(resolve => { this.shown = resolve; });
  private shown!: () => void;

  async onOpen(): Promise<void> {
    this.contentEl.empty(); this.contentEl.addClass('research-log');
    this.contentEl.createEl('p', { text: 'Reading your notes…' });
    // A pane restored at startup opens before Obsidian knows the files of the vault.
    this.app.workspace.onLayoutReady(() => { void this.start(); });
  }
  private async start(): Promise<void> {
    await this.store.load();
    if (this.closed) return;
    this.stop = this.store.listen(() => this.refresh());
    this.build(); this.shown();
  }
  async onClose(): Promise<void> {
    this.closed = true;
    this.stop?.(); this.stop = undefined; this.network = undefined;
    if (this.rendered) this.removeChild(this.rendered);
    this.rendered = undefined;
    await this.store.flush();
  }

  /** Obsidian calls this when the pane gets a new size, also when it is first shown. */
  onResize(): void { if (this.network && !this.store.state.camera) this.network.fit(); }

  private build(): void {
    const el = this.contentEl, { state, log } = this.store;
    el.empty(); el.addClass('research-log');
    const bar = el.createDiv({ cls: 'research-log-bar' });
    const modes = bar.createDiv({ cls: 'research-log-modes' });
    for (const [mode, icon, label] of [['catalogue', 'list-tree', 'Catalogue'], ['network', 'waypoints', 'Network']] as const) {
      const button = modes.createEl('button', { cls: state.mode === mode ? 'mod-cta' : '' });
      setIcon(button.createEl('span', { cls: 'research-log-icon' }), icon); button.createEl('span', { text: label });
      button.setAttribute('aria-pressed', String(state.mode === mode));
      button.addEventListener('click', () => { state.mode = mode; this.store.save(); this.build(); });
    }
    const search = bar.createEl('input', { type: 'search', placeholder: 'Search entries' });
    search.value = state.filters.query; search.setAttribute('aria-label', 'Search entries');
    search.addEventListener('input', () => { state.filters.query = search.value; this.store.save(); this.show(); });
    const choice = (label: string, value: string, options: [string, string][], change: (value: string) => void) => {
      const input = bar.createEl('select', { cls: 'dropdown' }); input.setAttribute('aria-label', label);
      for (const [key, name] of options) input.createEl('option', { text: name, value: key });
      input.value = value;
      input.addEventListener('change', () => { change(input.value); this.store.save(); this.show(); });
    };
    const filter = (key: keyof Filters) => (value: string) => { (state.filters as unknown as Record<string, string>)[key] = value; };
    const questions = [...log.entries.values()].filter(entry => entry.kind === 'question');
    if (state.filters.investigation && state.filters.investigation !== 'none' && !log.entries.has(state.filters.investigation)) state.filters.investigation = '';
    choice('Central question', state.filters.investigation, [['', 'All questions'], ...questions.map((q): [string, string] => [q.path, q.title]), ['none', 'No central question']], filter('investigation'));
    choice('Type', state.filters.kind, [['', 'All types'], ...Object.entries(KINDS).map(([key, kind]): [string, string] => [key, kind.plural])], filter('kind'));
    choice('Status', state.filters.status, [['', 'Any status'], ...Object.entries(STATUSES)], filter('status'));
    choice('Show only', state.filters.only, [['', 'Everything'], ['new', 'New or changed'], ['questions', 'With open questions'], ['unlinked', 'Not linked yet']], filter('only'));
    if (state.mode === 'catalogue') {
      choice('Group by', state.group, [['investigation', 'By question'], ['topic', 'By topic'], ['kind', 'By type']], value => { state.group = value as Group; });
      choice('Sort by', state.sort, [['title', 'A to Z'], ['newest', 'Newest first'], ['oldest', 'Oldest first'], ['connections', 'Most linked']], value => { state.sort = value as Sort; });
    }
    else {
      choice('Arrange cards', state.arrange, [['links', 'Arranged by links'], ['question', 'Grouped by question']], value => {
        state.arrange = value as LogState['arrange']; state.camera = undefined;
      });
    }
    this.count = bar.createEl('small');
    const add = bar.createDiv({ cls: 'research-vault-controls' });
    add.createEl('button', { text: 'New lead' }).addEventListener('click', () => this.host.newLead());
    add.createEl('button', { text: 'New question' }).addEventListener('click', () => this.host.newQuestion());
    const body = el.createDiv({ cls: 'research-log-body' });
    this.main = body.createDiv({ cls: `research-log-main is-${state.mode}` });
    this.side = body.createDiv({ cls: 'research-log-panel' });
    this.network = state.mode === 'network' ? new Network(this.main, this.store, path => this.select(path), edge => this.selectEdge(edge), () => this.edge,
      proceed => this.host.confirm('Rearrange all cards?', `${state.arrange === 'question' ? 'Cards go back to the area of their main central question.' : 'Cards get new places so that connected ones stand together.'} Pinned cards, the ones you moved yourself, stay.`, 'Rearrange', proceed), () => this.deselect()) : undefined;
    this.show(true); this.showPanel();
  }

  /** The entries in the current mode; the network is already drawn when it was just made. */
  private show(fresh = false): void {
    if (!this.main) return;
    if (this.network) { if (!fresh) this.network.draw(); }
    else {
      const main = this.main, focused = main.contains(document.activeElement);
      keepScroll(main, () => { main.empty(); catalogue(main, this.store, path => this.select(path)); });
      if (focused) main.querySelector<HTMLElement>('.is-selected')?.focus({ preventScroll: true });
    }
    this.count?.setText(`${matching(this.store.log, this.store.state.filters, this.store.state.viewed).length} of ${this.store.log.entries.size}`);
  }

  /** Notes changed: the same place, filters and selection, with the new content. */
  private refresh(): void {
    if (!this.main) return;
    const typing = this.contentEl.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement;
    // Rebuilding the bar would take the cursor out of the search field.
    if (typing) { this.show(); this.showPanel(); } else keepScroll(this.contentEl, () => this.build());
  }

  select(path: string): void {
    const { state } = this.store;
    this.edge = undefined; state.selected = path;
    this.store.see(path); this.store.save();
    this.show(); this.showPanel(true);
    this.network?.reveal(path);
  }

  private deselect(): void {
    if (!this.edge && !this.store.state.selected) return;
    this.edge = undefined; this.store.state.selected = undefined;
    this.store.save(); this.show(); this.showPanel(true);
  }

  private selectEdge(edge: Edge): void {
    this.edge = edge.key; this.network?.draw(); this.showPanel(true);
  }

  private showPanel(top = false): void {
    const side = this.side;
    if (!side) return;
    if (this.rendered) this.removeChild(this.rendered);
    this.rendered = this.addChild(new Component());
    const host: PanelHost = {
      app: this.app, store: this.store, component: this.rendered, select: path => this.select(path),
      openNote: path => this.host.openNote(path), setStatus: (path, status) => this.host.setStatus(path, status),
      redraw: () => { this.show(); this.showPanel(); },
    };
    const build = () => {
      side.empty();
      const edge = this.edge ? this.store.log.edges.find(item => item.key === this.edge) : undefined;
      const entry = this.store.log.entries.get(this.store.state.selected ?? '');
      if (edge) edgePanel(side, host, edge);
      else if (entry) entryPanel(side, host, entry);
      else {
        side.createEl('h3', { text: 'Research Log' });
        side.createEl('p', { text: 'Choose an entry to read it here. In the network, choose a line to see why two entries are connected.' });
        if (![...this.store.log.entries.values()].some(item => item.kind === 'question')) {
          side.createEl('p', { text: 'Tip: write three to six central questions with New question. Each gives its entries a color.' });
        }
      }
    };
    if (top) { build(); side.scrollTop = 0; } else keepScroll(side, build);
  }
}
