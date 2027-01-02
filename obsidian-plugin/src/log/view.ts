import { Component, ItemView, WorkspaceLeaf, setIcon } from 'obsidian';
import { keepScroll } from '../dom';
import { catalogue } from './catalogue';
import { LogStore } from './index';
import { Connection, Edge, Entry, Filters, KINDS, Kind, STATUSES, Status, arranges, matching } from './model';
import { Network } from './network';
import { entryPanel, edgePanel, PanelHost } from './panel';

export const LOG_VIEW = 'research-vault-log';
export interface LogHost {
  openNote(path: string): void;
  setStatus(path: string, status: Status): void;
  newLead(): void;
  newField(): void;
  newTopic(): void;
  addLink(from: Entry, to: Entry): void;
  removeLink(connection: Connection): void;
}

/** The Research Log: one selection and one set of filters behind two ways of looking. */
export class LogView extends ItemView {
  private main?: HTMLElement;
  private side?: HTMLElement;
  private count?: HTMLElement;
  private network?: Network;
  private edge?: string;
  // The first entry of a new link, while the user looks for the second.
  private from?: string;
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
    this.contentEl.addEventListener('keydown', event => { if (event.key === 'Escape' && this.from) this.link(this.from); });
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
    for (const kind of ['field', 'topic'] as const) {
      const notes = [...log.entries.values()].filter(entry => entry.kind === kind).sort((a, b) => a.title.localeCompare(b.title)), chosen = state.filters[kind];
      if (chosen && chosen !== 'none' && !notes.some(note => note.path === chosen)) state.filters[kind] = '';
      choice(KINDS[kind].label, state.filters[kind], [['', `All ${kind}s`], ...notes.map((note): [string, string] => [note.path, note.title]), ['none', `No ${kind}`]], filter(kind));
    }
    const kinds = (Object.keys(KINDS) as Kind[]).filter(kind => !arranges(kind));
    if (state.filters.kind && !kinds.includes(state.filters.kind)) state.filters.kind = '';
    choice('Type', state.filters.kind, [['', 'All types'], ...kinds.map((kind): [string, string] => [kind, KINDS[kind].plural])], filter('kind'));
    choice('Status', state.filters.status, [['', 'Any status'], ...Object.entries(STATUSES)], filter('status'));
    choice('Show only', state.filters.only, [['', 'Everything'], ['new', 'New or changed'], ['questions', 'With open questions'], ['unlinked', 'Not linked yet']], filter('only'));
    this.count = bar.createEl('small');
    const add = bar.createDiv({ cls: 'research-vault-controls' });
    add.createEl('button', { text: 'New rumor' }).addEventListener('click', () => this.host.newLead());
    add.createEl('button', { text: 'New field' }).addEventListener('click', () => this.host.newField());
    add.createEl('button', { text: 'New topic' }).addEventListener('click', () => this.host.newTopic());
    const body = el.createDiv({ cls: 'research-log-body' });
    this.main = body.createDiv({ cls: `research-log-main is-${state.mode}${this.from ? ' is-linking' : ''}` });
    this.side = body.createDiv({ cls: 'research-log-panel' });
    this.network = state.mode === 'network' ? new Network(this.main, this.store, path => this.pick(path), edge => this.selectEdge(edge), () => this.edge, () => this.deselect()) : undefined;
    this.show(true); this.showPanel();
  }

  /** The entries in the current mode; the network is already drawn when it was just made. */
  private show(fresh = false): void {
    if (!this.main) return;
    if (this.network) { if (!fresh) this.network.draw(); }
    else {
      const main = this.main, focused = main.contains(document.activeElement);
      keepScroll(main, () => { main.empty(); catalogue(main, this.store, path => this.pick(path)); });
      if (focused) main.querySelector<HTMLElement>('.is-selected')?.focus({ preventScroll: true });
    }
    const { log, state } = this.store, all = [...log.entries.values()].filter(entry => !arranges(entry.kind)).length;
    this.count?.setText(`${matching(log, state.filters, state.viewed).length} of ${all}`);
  }

  /** Notes changed: the same place, filters and selection, with the new content. */
  private refresh(): void {
    if (!this.main) return;
    const typing = this.contentEl.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement;
    // Rebuilding the bar would take the cursor out of the search field.
    if (typing) { this.show(); this.showPanel(); } else keepScroll(this.contentEl, () => this.build());
  }

  /** Starts a link from an entry, or gives it up. */
  private link(path: string): void {
    this.from = this.from ? undefined : path;
    this.main?.classList.toggle('is-linking', !!this.from);
    this.showPanel();
  }

  /** The user chose an entry: to read it, or as the other end of a link. */
  private pick(path: string): void {
    const { entries } = this.store.log, from = entries.get(this.from ?? ''), to = entries.get(path);
    if (!from || !to || arranges(to.kind)) { this.select(path); return; }
    this.link(from.path);
    if (from !== to) this.host.addLink(from, to);
  }

  select(path: string): void {
    const { state } = this.store;
    if (this.from) this.link(this.from);
    this.edge = undefined; state.selected = path;
    this.store.see(path); this.store.save();
    this.show(); this.showPanel(true);
    this.network?.reveal(path);
  }

  private deselect(): void {
    if (!this.edge && !this.store.state.selected) return;
    this.from = undefined; this.main?.classList.toggle('is-linking', false);
    this.edge = undefined; this.store.state.selected = undefined;
    this.store.save(); this.show(); this.showPanel(true);
  }

  private selectEdge(edge: Edge): void {
    if (this.from) this.link(this.from);
    this.edge = edge.key; this.network?.draw(); this.showPanel(true);
  }

  private showPanel(top = false): void {
    const side = this.side;
    if (!side) return;
    if (this.rendered) this.removeChild(this.rendered);
    this.rendered = this.addChild(new Component());
    const host: PanelHost = {
      app: this.app, store: this.store, component: this.rendered, select: path => this.pick(path),
      openNote: path => this.host.openNote(path), setStatus: (path, status) => this.host.setStatus(path, status),
      redraw: () => { this.show(); this.showPanel(); },
      linking: this.from, link: path => this.link(path), removeLink: connection => this.host.removeLink(connection),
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
        const kinds = new Set([...this.store.log.entries.values()].map(item => item.kind));
        if (!kinds.has('field')) side.createEl('p', { text: 'Tip: add the few fields of your project with New field. The catalogue lists each entry under one of them.' });
        if (!kinds.has('topic')) side.createEl('p', { text: 'Tip: add topics with New topic, or approve those an update suggests. Each has a color and a region in the network.' });
      }
    };
    if (top) { build(); side.scrollTop = 0; } else keepScroll(side, build);
  }
}
