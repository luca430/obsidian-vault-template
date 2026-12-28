import { setIcon } from 'obsidian';
import { activate } from '../dom';
import { LogStore } from './index';
import { Entry, KINDS, STATUSES, grouped, matching, plainText } from './model';

/** Marks shared by the list and the cards: status, open questions, not seen yet. */
export function badges(el: HTMLElement, store: LogStore, entry: Entry): void {
  if (entry.status && entry.status !== 'in-progress') el.createEl('span', { text: STATUSES[entry.status], cls: `research-log-badge is-${entry.status}` });
  if (entry.questions) el.createEl('span', { text: `? ${entry.questions}`, cls: 'research-log-badge', title: 'Open questions' });
  if (store.isNew(entry.path)) el.createEl('span', { cls: 'research-log-new', title: 'New or changed since you last opened it' });
}

/** Catalogue Mode: every entry as a line, under its questions, topics or type. */
export function catalogue(el: HTMLElement, store: LogStore, select: (path: string) => void): void {
  const { state, log } = store;
  const entries = matching(log, state.filters, state.viewed);
  const branches = grouped(log, entries, state.group, state.sort);
  if (!branches.length) {
    el.createEl('p', { cls: 'research-log-empty', text: log.entries.size ? 'No entry matches the filters.'
      : 'Nothing here yet. Approved papers, concepts and your own notes appear as entries. Start with Update in the Research sidebar, or add a lead.' });
    return;
  }
  for (const branch of branches) {
    const key = `${state.group} ${branch.key}`;
    const details = el.createEl('details', { cls: 'research-log-branch' });
    details.open = !state.closed.includes(key);
    details.style.setProperty('--entry-color', branch.question ? store.color(branch.question) : 'var(--text-faint)');
    const summary = details.createEl('summary');
    summary.createEl('span', { text: branch.title });
    summary.createEl('small', { text: ` ${branch.entries.length}` });
    details.addEventListener('toggle', () => {
      state.closed = state.closed.filter(other => other !== key);
      if (!details.open) state.closed.push(key);
      store.save();
    });
    if (branch.question) {
      const question = branch.question;
      const open = details.createDiv({ cls: `research-log-row is-question${state.selected === question ? ' is-selected' : ''}`, text: 'About this question' });
      activate(open, branch.title, () => select(question));
    }
    for (const entry of branch.entries) {
      const row = details.createDiv({ cls: `research-log-row is-${entry.status ?? entry.kind}${state.selected === entry.path ? ' is-selected' : ''}` });
      row.style.setProperty('--entry-color', store.color(entry.investigations[0]));
      setIcon(row.createEl('span', { cls: 'research-log-icon', title: KINDS[entry.kind].label }), KINDS[entry.kind].icon);
      const body = row.createDiv({ cls: 'research-log-row-text' });
      body.createEl('span', { text: entry.label });
      if (entry.title !== entry.label) body.createEl('small', { text: entry.title });
      else if (entry.gist) body.createEl('small', { text: plainText(entry.gist).slice(0, 140) });
      badges(row, store, entry);
      activate(row, `${KINDS[entry.kind].label}: ${entry.title}`, () => select(entry.path));
    }
    if (!branch.entries.length) details.createEl('p', { text: 'No entries yet.', cls: 'setting-item-description' });
  }
}
