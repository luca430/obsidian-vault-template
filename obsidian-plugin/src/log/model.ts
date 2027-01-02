/** Notes as entries and connections. Only reads Markdown; knows nothing of Obsidian or Python. */

export type Kind = 'literature' | 'manuscript' | 'personal' | 'concept' | 'field' | 'topic';
export type Status = 'lead' | 'in-progress';
// The names the user sees; notes keep the values, which the pipeline knows a rumor by.
export const STATUSES: Record<Status, string> = { lead: 'Rumor', 'in-progress': 'Documented' };
export const KINDS: Record<Kind, { label: string; plural: string; icon: string }> = {
  literature: { label: 'Paper', plural: 'Papers', icon: 'file-text' },
  manuscript: { label: 'My work', plural: 'My works', icon: 'pen-tool' },
  personal: { label: 'My note', plural: 'My notes', icon: 'sticky-note' },
  concept: { label: 'Concept', plural: 'Concepts', icon: 'lightbulb' },
  field: { label: 'Field', plural: 'Fields', icon: 'globe' },
  topic: { label: 'Topic', plural: 'Topics', icon: 'tag' },
};
const folders: [string, Kind][] = [
  ['Literature/', 'literature'], ['My Work/', 'manuscript'], ['My Notes/', 'personal'],
  ['Concepts/', 'concept'], ['Fields/', 'field'], ['Topics/', 'topic'],
];
/** Fields and topics arrange the entries; they are not entries of the log themselves. */
export const arranges = (kind: Kind): boolean => kind === 'field' || kind === 'topic';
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
  // The path of the one field it belongs to, and whether the note names others, too.
  field?: string;
  manyFields: boolean;
  // Paths of topics; the first one gives the color.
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
  // The block name of the statement that carries the link, if it has one.
  idea?: string;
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
export interface Parsed { entry: Entry; links: (Link & { relation: string; text: string; explanation: string; idea?: string })[] }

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
        relation, text: only ? '' : said, explanation: why, ...(block ? { idea: block } : {}),
      });
    }
  }
  const name = path.split('/').pop()!.replace(/\.md$/, '');
  title ||= name;
  if (!gist) gist = firstText(body);
  const authors = texts(properties.authors), year = Number(texts(properties.year)[0]);
  const status = texts(properties.status)[0]?.toLowerCase();
  const linked = (value: unknown, wanted: Kind) => [...new Set(texts(value).flatMap(link => {
    const target = resolve(link.replace(/^\[\[|\]\]$/g, '').split(/[|#]/)[0].trim(), path);
    return target && kindOf(target) === wanted ? [target] : [];
  }))];
  const fields = linked(properties.field, 'field'), topics = linked(properties.topics, 'topic');
  const named = [...texts(properties.field), ...texts(properties.topics)].map(plainText);
  const label = kind === 'literature' ? texts(properties.aliases)[0] ?? title : title;
  return {
    links,
    entry: {
      path, kind, title, label, gist, questions, facts,
      topics: kind === 'topic' ? [path] : arranges(kind) ? [] : topics,
      status: arranges(kind) ? undefined : status && status in STATUSES ? status as Status : 'in-progress',
      field: kind === 'field' ? path : arranges(kind) ? undefined : fields[0], manyFields: fields.length > 1,
      year: Number.isFinite(year) && year ? year : undefined,
      version: hash(body), search: [title, label, ...authors, ...named, plainText(body)].join(' ').toLocaleLowerCase(),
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
        explanation: link.explanation, targetText: link.block ? target.facts[link.block] ?? '' : '', ...(link.idea ? { idea: link.idea } : {}),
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

// `field` and `topic` are the path of a note, or 'none' for entries without one.
export interface Filters { query: string; kind: '' | Kind; status: '' | Status; field: string; topic: string; only: '' | 'new' | 'questions' | 'unlinked' }
export const noFilters = (): Filters => ({ query: '', kind: '', status: '', field: '', topic: '', only: '' });
export const filtering = (filters: Filters): boolean => Object.values(filters).some(value => value.trim() !== '');

/** The entries the filters let through. */
export function matching(log: Log, filters: Filters, viewed: Record<string, string>): Entry[] {
  const words = filters.query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return [...log.entries.values()].filter(entry => !arranges(entry.kind)
    && (!filters.kind || entry.kind === filters.kind)
    && (!filters.status || entry.status === filters.status)
    && (!filters.field || (entry.field ?? 'none') === filters.field)
    && (!filters.topic || (filters.topic === 'none' ? !entry.topics.length : entry.topics.includes(filters.topic)))
    && (filters.only !== 'new' || viewed[entry.path] !== entry.version)
    && (filters.only !== 'questions' || entry.questions > 0)
    && (filters.only !== 'unlinked' || !log.byEntry.get(entry.path)?.length)
    && words.every(word => entry.search.includes(word)));
}

export interface Branch { field?: string; title: string; entries: Entry[] }
/** Every entry once, under its field; fields and entries from A to Z. */
export function byField(log: Log, entries: Entry[], empty: boolean): Branch[] {
  const byTitle = (a: Entry, b: Entry) => a.label.localeCompare(b.label) || a.path.localeCompare(b.path);
  const fields = [...log.entries.values()].filter(entry => entry.kind === 'field').sort(byTitle);
  const branch = (title: string, field?: string): Branch => ({ field, title, entries: entries.filter(entry => entry.field === field).sort(byTitle) });
  const without = branch('No field');
  return [...fields.map(field => branch(field.title, field.path)).filter(({ entries }) => empty || entries.length), ...(without.entries.length ? [without] : [])];
}
