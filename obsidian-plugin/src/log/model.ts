/** Notes as entries and connections. Only reads Markdown; knows nothing of Obsidian or Python. */

export type Kind = 'literature' | 'manuscript' | 'personal' | 'concept' | 'question';
export type Status = 'lead' | 'in-progress';
// The names the user sees; notes keep the values, which the pipeline knows a rumor by.
export const STATUSES: Record<Status, string> = { lead: 'Rumor', 'in-progress': 'Documented' };
export const KINDS: Record<Kind, { label: string; plural: string; icon: string }> = {
  literature: { label: 'Paper', plural: 'Papers', icon: 'file-text' },
  manuscript: { label: 'My work', plural: 'My works', icon: 'pen-tool' },
  personal: { label: 'My note', plural: 'My notes', icon: 'sticky-note' },
  concept: { label: 'Concept', plural: 'Concepts', icon: 'lightbulb' },
  question: { label: 'Central question', plural: 'Central questions', icon: 'help-circle' },
};
const folders: [string, Kind][] = [
  ['Literature/', 'literature'], ['My Work/', 'manuscript'], ['My Notes/', 'personal'],
  ['Concepts/', 'concept'], ['Questions/', 'question'],
];
// Relations as they are written in notes, and how they read from the other end.
export const RELATIONS: Record<string, string> = {
  applies: 'applied by', generalizes: 'special case of', 'special case of': 'generalizes',
  supports: 'supported by', contradicts: 'contradicts', 'same idea as': 'same idea as',
};

export interface Link { target: string; block?: string; label: string }
export interface Entry {
  path: string;
  kind: Kind;
  title: string;
  // Short name for a card: Author 1998, or the title.
  label: string;
  gist: string;
  status?: Status;
  // Paths of central questions; the first one gives the color.
  investigations: string[];
  topics: string[];
  year?: number;
  questions: number;
  // Changes whenever the text does; compared with the text last viewed.
  version: string;
  search: string;
  // The text of each bullet that others can point to, by its block name.
  facts: Record<string, string>;
}
/** One written link: where it stands, what it says, and what it points to. */
export interface Connection {
  source: string;
  target: string;
  // One of RELATIONS, or '' for a plain link.
  relation: string;
  // The statement that carries the link, and the one it points to.
  text: string;
  explanation: string;
  targetText: string;
}
/** All links between two entries; drawn as one line. */
export interface Edge { key: string; a: string; b: string; connections: Connection[] }
export interface Log { entries: Map<string, Entry>; edges: Edge[]; byEntry: Map<string, Connection[]> }

export type Resolve = (link: string, source: string) => string | undefined;
export interface Parsed { entry: Entry; links: (Link & { relation: string; text: string; explanation: string })[] }

const wikilink = /\[\[([^\]|#]*)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]/g;
const texts = (value: unknown): string[] => (Array.isArray(value) ? value : [value])
  .filter((v): v is string | number => typeof v === 'string' || typeof v === 'number').map(v => String(v).trim()).filter(Boolean);

export function kindOf(path: string): Kind | undefined {
  return path.endsWith('.md') ? folders.find(([folder]) => path.startsWith(folder))?.[1] : undefined;
}

export function hash(text: string): string {
  let value = 5381;
  for (let i = 0; i < text.length; i++) value = ((value * 33) ^ text.charCodeAt(i)) >>> 0;
  return value.toString(36);
}

/** The properties block and the rest; the text is untouched when there is no such block. */
export function splitNote(text: string): { properties: string; body: string } {
  const clean = text.replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?\n)?---(?:\n|$)/.exec(clean);
  return match ? { properties: match[1] ?? '', body: clean.slice(match[0].length) } : { properties: '', body: clean };
}

/** Text without link syntax, sources or block names, for one-line display and search. */
export function plainText(markdown: string): string {
  return markdown.replace(wikilink, (_all, target: string, _block, label?: string) => label || target.split('/').pop() || '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s\^[A-Za-z0-9-]+\s*$/, '').replace(/\*\*?|__/g, '').replace(/\s+/g, ' ').trim();
}

/** The statement of a bullet: what precedes its links and its source reference. */
function statement(line: string): string {
  let text = line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '').replace(/\s\^[A-Za-z0-9-]+\s*$/, '');
  const arrow = text.search(/ → (?=\*[^*]+\* \[\[|\[\[)/);
  if (arrow >= 0) text = text.slice(0, arrow);
  // A trailing group holds sources: page links, file names, or notes in a concept.
  return text.replace(/\s*\((?=\[\[|\[[^\]]*\]\(|[^()]*\.(?:tex|pdf)\b)(?:[^()]|\([^()]*\))*\)\s*$/, '').trim();
}

export function parseNote(path: string, text: string, properties: Record<string, unknown>, resolve: Resolve): Parsed | undefined {
  const kind = kindOf(path);
  if (!kind) return undefined;
  const { body } = splitNote(text);
  const facts: Record<string, string> = {};
  const links: Parsed['links'] = [];
  let title = '', gist = '', section = '', questions = 0, fence = '';
  for (const raw of body.split('\n')) {
    const mark = /^\s*(```+|~~~+)/.exec(raw)?.[1];
    if (mark) { fence = fence ? (mark.startsWith(fence) ? '' : fence) : mark; continue; }
    if (fence) continue;
    const line = raw.replace(/<!--.*?-->/g, '').replace(/`[^`]*`/g, code => code.replace(/[[\]]/g, ' '));
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      if (heading[1].length === 1 && !title) title = plainText(heading[2]);
      else section = heading[2].trim().toLowerCase();
      continue;
    }
    if (!line.trim()) continue;
    const bullet = /^\s*(?:[-*+]|\d+\.)\s/.test(line);
    if (/^\*\*Gist:\*\*/.test(line)) gist = line.replace(/^\*\*Gist:\*\*\s*/, '').trim();
    if (bullet && section === 'open questions') questions++;
    const said = statement(line);
    const block = /\s\^([A-Za-z0-9-]+)\s*$/.exec(line)?.[1];
    if (block) facts[block] = said;
    for (const match of line.matchAll(wikilink)) {
      const target = resolve(match[1].trim(), path);
      if (!target || target === path || !kindOf(target)) continue;
      const before = /\*([^*]+)\*\s*$/.exec(line.slice(0, match.index))?.[1].trim().toLowerCase() ?? '';
      const relation = before in RELATIONS ? before : '';
      // “relation [[note]]: why”, the form of a line that is only a connection.
      const only = line.slice(0, match.index).replace(/^\s*(?:[-*+]|\d+\.)\s+/, '').replace(/\*[^*]+\*\s*$/, '').trim() === '';
      const why = only ? /^\s*:\s*(.+)$/.exec(line.slice(match.index! + match[0].length))?.[1].trim() ?? '' : '';
      links.push({
        target, block: match[2]?.startsWith('^') ? match[2].slice(1) : undefined, label: match[3] ?? '',
        relation, text: only ? '' : said, explanation: why,
      });
    }
  }
  const name = path.split('/').pop()!.replace(/\.md$/, '');
  title ||= name;
  if (!gist) gist = firstText(body);
  const authors = texts(properties.authors), year = Number(texts(properties.year)[0]);
  const status = texts(properties.status)[0]?.toLowerCase();
  const investigations = texts(properties.investigations).flatMap(value => {
    const target = resolve(value.replace(/^\[\[|\]\]$/g, '').split(/[|#]/)[0].trim(), path);
    return target && kindOf(target) === 'question' ? [target] : [];
  });
  const label = kind === 'literature' ? texts(properties.aliases)[0] ?? title : title;
  const topics = texts(properties.topics);
  return {
    links,
    entry: {
      path, kind, title, label, gist, topics, questions, facts,
      status: kind === 'question' ? undefined : status && status in STATUSES ? status as Status : 'in-progress',
      investigations: kind === 'question' ? [path] : [...new Set(investigations)],
      year: Number.isFinite(year) && year ? year : undefined,
      version: hash(body), search: [title, label, ...authors, ...topics, plainText(body)].join(' ').toLocaleLowerCase(),
    },
  };
}

/** The first plain paragraph or statement, for entries without a gist. */
function firstText(body: string): string {
  for (const line of body.split('\n')) {
    const clean = line.replace(/<!--.*?-->/g, '').trim();
    if (!clean || /^(#|>|```|~~~|---|\|)/.test(clean)) continue;
    return plainText(statement(clean)).slice(0, 300);
  }
  return '';
}

export function buildLog(notes: Parsed[]): Log {
  const entries = new Map(notes.map(note => [note.entry.path, note.entry]));
  const byEntry = new Map<string, Connection[]>([...entries.keys()].map(path => [path, []]));
  const edges = new Map<string, Edge>();
  for (const { entry, links } of notes) {
    for (const link of links) {
      const target = entries.get(link.target);
      if (!target) continue;
      const connection: Connection = {
        source: entry.path, target: link.target, relation: link.relation, text: link.text,
        explanation: link.explanation, targetText: link.block ? target.facts[link.block] ?? '' : '',
      };
      byEntry.get(entry.path)!.push(connection); byEntry.get(link.target)!.push(connection);
      const [a, b] = [entry.path, link.target].sort();
      const key = `${a}\n${b}`;
      const edge = edges.get(key) ?? { key, a, b, connections: [] };
      edge.connections.push(connection); edges.set(key, edge);
    }
  }
  return { entries, edges: [...edges.values()], byEntry };
}

/** What an edge says at a glance; a plain mention never hides a stated relation. */
export function mainConnection(edge: Edge): Connection {
  return edge.connections.find(c => c.relation === 'contradicts') ?? edge.connections.find(c => c.relation) ?? edge.connections[0];
}

export type Group = 'investigation' | 'topic' | 'kind';
export type Sort = 'title' | 'newest' | 'oldest' | 'connections';
export interface Filters { query: string; kind: '' | Kind; status: '' | Status; investigation: string; only: '' | 'new' | 'questions' | 'unlinked' }
export const noFilters = (): Filters => ({ query: '', kind: '', status: '', investigation: '', only: '' });

export function matching(log: Log, filters: Filters, viewed: Record<string, string>): Entry[] {
  const words = filters.query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return [...log.entries.values()].filter(entry =>
    (!filters.kind || entry.kind === filters.kind)
    && (!filters.status || entry.status === filters.status)
    && (!filters.investigation || (filters.investigation === 'none' ? !entry.investigations.length : entry.investigations.includes(filters.investigation)))
    && (filters.only !== 'new' || viewed[entry.path] !== entry.version)
    && (filters.only !== 'questions' || entry.questions > 0)
    && (filters.only !== 'unlinked' || !log.byEntry.get(entry.path)?.length)
    && words.every(word => entry.search.includes(word)));
}

export interface Branch { key: string; title: string; question?: string; entries: Entry[] }
/** Entries under their groups; one with several questions or topics appears under each. */
export function grouped(log: Log, entries: Entry[], group: Group, sort: Sort): Branch[] {
  const branches = new Map<string, Branch>();
  const add = (key: string, title: string, entry?: Entry, question?: string) => {
    const branch = branches.get(key) ?? { key, title, question, entries: [] };
    if (entry) branch.entries.push(entry);
    branches.set(key, branch);
  };
  const none = '\uffff';
  for (const entry of entries) {
    if (group === 'kind') add(String(Object.keys(KINDS).indexOf(entry.kind)), KINDS[entry.kind].plural, entry);
    else if (group === 'topic') {
      if (entry.kind === 'question') continue;
      for (const topic of entry.topics) add(topic.toLocaleLowerCase(), topic, entry);
      if (!entry.topics.length) add(none, 'No topic', entry);
    } else if (entry.kind === 'question') add(entry.path, entry.title, undefined, entry.path);
    else {
      for (const path of entry.investigations) add(path, log.entries.get(path)?.title ?? path, entry, path);
      if (!entry.investigations.length) add(none, 'No central question', entry);
    }
  }
  const degree = (entry: Entry) => log.byEntry.get(entry.path)?.length ?? 0;
  const byTitle = (a: Entry, b: Entry) => a.label.localeCompare(b.label) || a.path.localeCompare(b.path);
  const order: Record<Sort, (a: Entry, b: Entry) => number> = {
    title: byTitle,
    newest: (a, b) => (b.year ?? 0) - (a.year ?? 0) || byTitle(a, b),
    oldest: (a, b) => (a.year ?? 9999) - (b.year ?? 9999) || byTitle(a, b),
    connections: (a, b) => degree(b) - degree(a) || byTitle(a, b),
  };
  for (const branch of branches.values()) branch.entries.sort(order[sort]);
  return [...branches.values()].sort((a, b) => Number(a.key === none) - Number(b.key === none)
    || (group === 'kind' ? a.key.localeCompare(b.key) : a.title.localeCompare(b.title)));
}
