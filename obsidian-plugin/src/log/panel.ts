import { App, Component, TFile, setIcon } from 'obsidian';
import { activate, markdown } from '../dom';
import { LogStore } from './index';
import { Connection, Edge, Entry, KINDS, RELATIONS, STATUSES, Status, arranges, splitNote } from './model';

export interface PanelHost {
  app: App;
  store: LogStore;
  component: Component;
  select(path: string): void;
  openNote(path: string): void;
  setStatus(path: string, status: Status): void;
  redraw(): void;
  // The entry whose link waits for its other end.
  linking?: string;
  link(path: string): void;
  removeLink(connection: Connection): void;
}

function button(el: HTMLElement, label: string, action: () => void): void {
  el.createEl('button', { text: label }).addEventListener('click', action);
}

function chip(el: HTMLElement, host: PanelHost, entry: Entry): void {
  const link = el.createEl('span', { cls: 'research-log-chip' });
  link.style.setProperty('--entry-color', host.store.color(entry.topics[0]));
  setIcon(link.createEl('span', { cls: 'research-log-icon' }), host.store.look.icons[entry.kind]);
  link.createEl('span', { text: entry.label });
  activate(link, `${KINDS[entry.kind].label}: ${entry.title}`, () => host.select(entry.path));
}

/** Markdown whose note links are followed inside the Research Log. */
function say(el: HTMLElement, host: PanelHost, text: string, source: string): void {
  markdown(host.app, text, el, source, host.component, link => {
    const target = host.app.metadataCache.getFirstLinkpathDest(link.split('#')[0], source)?.path;
    if (target && host.store.log.entries.has(target)) host.select(target); else if (target) host.openNote(target);
  });
}

/** The note without what the panel shows elsewhere: its title and hidden markers. */
export function readable(text: string): string {
  return splitNote(text).body.replace(/<!--[\s\S]*?-->\n?/g, '').replace(/^\s*# .*\n/, '')
    .replace(/[ \t]\^[A-Za-z0-9-]+[ \t]*$/gm, '')
    .replace(/\n## Your additions\n+Write here\. This section is never changed by the tool\.\s*$/, '\n').trim();
}

export function entryPanel(el: HTMLElement, host: PanelHost, entry: Entry): void {
  const { store } = host;
  const head = el.createDiv({ cls: 'research-log-panel-head' });
  head.style.setProperty('--entry-color', store.color(entry.topics[0]));
  head.createEl('small', { text: KINDS[entry.kind].label });
  head.createEl('h3', { text: entry.title });
  if (!arranges(entry.kind)) {
    const places = [entry.field ?? '', ...entry.topics].flatMap(path => store.log.entries.get(path) ?? []);
    if (places.length) { const row = head.createDiv(); for (const place of places) chip(row, host, place); }
    if (entry.manyFields) head.createEl('p', { text: 'This note names several fields. Only the first one counts.', cls: 'research-vault-warning' });
  }
  const actions = head.createDiv({ cls: 'research-vault-controls' });
  button(actions, 'Open note', () => host.openNote(entry.path));
  if (!arranges(entry.kind)) button(actions, host.linking ? 'Cancel link' : 'Link to…', () => host.link(entry.path));
  if (entry.status) {
    const status = actions.createEl('select', { cls: 'dropdown' });
    status.setAttribute('aria-label', 'Status of this entry');
    for (const [value, label] of Object.entries(STATUSES)) status.createEl('option', { text: label, value });
    status.value = entry.status;
    status.addEventListener('change', () => host.setStatus(entry.path, status.value as Status));
  }
  if (store.state.map[entry.path]?.pinned) {
    // Without a place, the card is put back in the region of its topics.
    button(actions, 'Unpin card', () => { delete store.state.map[entry.path]; store.save(); host.redraw(); });
  }
  if (host.linking) head.createEl('p', { text: 'Now choose the other entry, in the network or in the catalogue. Esc cancels.', cls: 'research-log-linking' });
  const body = el.createDiv({ cls: 'research-log-note' });
  const file = store.note(entry.path);
  if (file instanceof TFile) {
    void host.app.vault.cachedRead(file).then(text => say(body, host, readable(text), entry.path));
  }
  const members = arranges(entry.kind) ? [...store.log.entries.values()].filter(other => !arranges(other.kind) && (other.field === entry.path || other.topics.includes(entry.path))) : [];
  if (members.length) {
    el.createEl('h4', { text: `Entries of this ${entry.kind} (${members.length})` });
    const row = el.createDiv(); for (const member of members) chip(row, host, member);
  }
  // Links written here are already in the text above; these come from other notes.
  const incoming = (store.log.byEntry.get(entry.path) ?? []).filter(connection => connection.target === entry.path);
  if (incoming.length) {
    el.createEl('h4', { text: `Linked from (${incoming.length})` });
    for (const connection of incoming) {
      const from = store.log.entries.get(connection.source);
      if (!from) continue;
      const row = el.createDiv({ cls: 'research-log-incoming' });
      row.createEl('small', { text: connection.relation ? RELATIONS[connection.relation] : 'mentioned by' });
      chip(row, host, from);
      const said = connection.explanation || connection.text;
      if (said) say(row.createDiv({ cls: 'setting-item-description' }), host, said, connection.source);
    }
  }
}

/** Why two entries are connected: each written link with the statements on both sides. */
export function edgePanel(el: HTMLElement, host: PanelHost, edge: Edge): void {
  el.createEl('h3', { text: 'Connection' });
  const part = (path: string, said: string, source: string) => {
    const entry = host.store.log.entries.get(path);
    if (!entry) return;
    const row = el.createDiv({ cls: 'research-log-incoming' });
    chip(row, host, entry);
    if (said) say(row.createDiv(), host, said, source);
  };
  for (const connection of [...edge.connections].sort((a, b) => Number(!a.relation) - Number(!b.relation))) {
    part(connection.source, connection.text, connection.source);
    el.createEl('p', { text: `↓ ${connection.relation || 'mentions'}`, cls: 'research-log-relation' });
    part(connection.target, connection.targetText, connection.target);
    if (connection.explanation) say(el.createDiv({ cls: 'setting-item-description' }), host, connection.explanation, connection.source);
    const actions = el.createDiv({ cls: 'research-vault-controls' });
    button(actions, 'Open where it is written', () => host.openNote(connection.source));
    // A mention is part of a sentence; only a stated relationship can be taken out.
    if (connection.relation) button(actions, 'Remove link', () => host.removeLink(connection));
  }
}
