import { App, TAbstractFile, TFile, parseYaml } from 'obsidian';
import { isRecord } from '../protocol';
import { Filters, Group, Log, Parsed, Sort, buildLog, kindOf, noFilters, parseNote, splitNote } from './model';
import { LINES } from './lines';
import { CELL, FIRST_CELL, Places, Point } from './layout';

/** What the plugin remembers about the Research Log. Everything else is in the notes. */
export interface LogState {
  mode: 'catalogue' | 'network';
  selected?: string;
  filters: Filters;
  group: Group;
  sort: Sort;
  closed: string[];
  places: Places;
  // The grid the places were made for.
  cell: Point;
  legend: boolean;
  // The relations whose lines are not drawn.
  hidden: string[];
  camera?: { x: number; y: number; zoom: number };
  // The version of each entry when it was last opened.
  viewed: Record<string, string>;
  // The color of each central question, kept when others are added.
  colors: Record<string, number>;
}
export const emptyState = (): LogState => ({
  mode: 'catalogue', filters: noFilters(), group: 'investigation', sort: 'title', closed: [], places: {}, cell: { ...CELL }, legend: true, hidden: [], viewed: {}, colors: {},
});
export const COLORS = ['blue', 'orange', 'green', 'purple', 'red', 'cyan', 'yellow', 'pink'];

/** Accepts only what the plugin itself would have written; anything else is forgotten. */
export function readState(value: unknown): LogState {
  const state = emptyState();
  if (!isRecord(value)) return state;
  if (value.mode === 'network') state.mode = 'network';
  if (typeof value.selected === 'string') state.selected = value.selected;
  if (['investigation', 'topic', 'kind'].includes(String(value.group))) state.group = value.group as Group;
  if (['title', 'newest', 'oldest', 'connections'].includes(String(value.sort))) state.sort = value.sort as Sort;
  if (isRecord(value.filters)) {
    for (const key of Object.keys(state.filters) as (keyof Filters)[]) {
      const item = value.filters[key];
      if (typeof item === 'string') (state.filters as unknown as Record<string, string>)[key] = item;
    }
  }
  if (Array.isArray(value.closed)) state.closed = value.closed.filter((key): key is string => typeof key === 'string');
  const camera = value.camera;
  if (isRecord(camera) && [camera.x, camera.y, camera.zoom].every(Number.isFinite)) {
    state.camera = { x: Number(camera.x), y: Number(camera.y), zoom: Math.min(2, Math.max(0.15, Number(camera.zoom))) };
  }
  if (value.legend === false) state.legend = false;
  if (Array.isArray(value.hidden)) { const hidden: unknown[] = value.hidden; state.hidden = LINES.map(([relation]) => relation).filter(relation => hidden.includes(relation)); }
  // Places made for another grid are spread to this one: the same picture with other gaps.
  const saved = value.cell, valid = isRecord(saved) && [saved.x, saved.y].every(n => Number.isFinite(n) && Number(n) > 0);
  const cell = valid ? { x: Number(saved.x), y: Number(saved.y) } : FIRST_CELL;
  const scale = { x: CELL.x / cell.x, y: CELL.y / cell.y };
  if (scale.x !== 1 || scale.y !== 1) state.camera = undefined;
  if (isRecord(value.places)) {
    for (const [path, place] of Object.entries(value.places)) {
      if (isRecord(place) && Number.isFinite(place.x) && Number.isFinite(place.y)) {
        state.places[path] = { x: Number(place.x) * scale.x, y: Number(place.y) * scale.y, ...(place.pinned === true ? { pinned: true } : {}) };
      }
    }
  }
  if (isRecord(value.viewed)) for (const [path, version] of Object.entries(value.viewed)) if (typeof version === 'string') state.viewed[path] = version;
  if (isRecord(value.colors)) for (const [path, color] of Object.entries(value.colors)) if (Number.isInteger(color)) state.colors[path] = Number(color);
  return state;
}

/** Reads the notes, keeps the log current while they change, and stores the view state. */
export class LogStore {
  state = emptyState();
  log: Log = buildLog([]);
  private parsed = new Map<string, { stamp: string; text: string; properties: Record<string, unknown> }>();
  private listeners = new Set<() => void>();
  private saving?: ReturnType<typeof setTimeout>;
  private rebuilding?: ReturnType<typeof setTimeout>;
  private loaded = false;
  private running?: Promise<void>;

  constructor(private app: App, private file: string) {}

  /** Call `changed` whenever the notes do; the result stops it. */
  listen(changed: () => void): () => void {
    this.listeners.add(changed);
    return () => { this.listeners.delete(changed); };
  }

  async load(): Promise<void> {
    if (!this.loaded) {
      this.loaded = true;
      try { this.state = readState(JSON.parse(await this.app.vault.adapter.read(this.file))); }
      catch { this.state = emptyState(); }
    }
    await this.rebuild();
  }

  /** A note changed; several changes in a row are read once. */
  touched(file: TAbstractFile): void {
    if (!this.loaded || !kindOf(file.path)) return;
    if (this.rebuilding) clearTimeout(this.rebuilding);
    this.rebuilding = setTimeout(() => { this.rebuilding = undefined; void this.rebuild(); }, 300);
  }

  /** A renamed note keeps its place, its color and what was seen of it. */
  renamed(file: TAbstractFile, old: string): void {
    for (const table of [this.state.places, this.state.viewed, this.state.colors] as Record<string, unknown>[]) {
      if (old in table) { table[file.path] = table[old]; delete table[old]; }
    }
    if (this.state.selected === old) this.state.selected = file.path;
    if (this.state.filters.investigation === old) this.state.filters.investigation = file.path;
    if (this.loaded) this.save();
    this.touched(file);
  }

  async rebuild(): Promise<void> {
    // One reading at a time: a slow older one must not replace a newer one.
    while (this.running) await this.running;
    this.running = this.read();
    try { await this.running; } finally { this.running = undefined; }
    for (const listener of this.listeners) listener();
  }

  private async read(): Promise<void> {
    const files = this.app.vault.getMarkdownFiles().filter(file => kindOf(file.path));
    const present = new Set(files.map(file => file.path));
    for (const path of [...this.parsed.keys()]) if (!present.has(path)) this.parsed.delete(path);
    await Promise.all(files.map(async file => {
      const stamp = `${file.stat.mtime} ${file.stat.size}`;
      if (this.parsed.get(file.path)?.stamp === stamp) return;
      try {
        const text = await this.app.vault.cachedRead(file);
        this.parsed.set(file.path, { stamp, text, properties: yaml(splitNote(text).properties) });
      } catch { this.parsed.delete(file.path); }
    }));
    // Links are resolved every time: a new note can be what an old link was waiting for.
    const resolve = (link: string, source: string) => this.app.metadataCache.getFirstLinkpathDest(link, source)?.path;
    const notes = files.flatMap((file): Parsed[] => {
      const note = this.parsed.get(file.path);
      const parsed = note && parseNote(file.path, note.text, note.properties, resolve);
      return parsed ? [parsed] : [];
    });
    this.log = buildLog(notes);
    this.assignColors();
  }

  private assignColors(): void {
    const questions = [...this.log.entries.values()].filter(entry => entry.kind === 'question').map(entry => entry.path).sort();
    const colors = this.state.colors;
    for (const path of questions) {
      if (path in colors) continue;
      const used = questions.filter(other => other in colors).map(other => colors[other]);
      const free = COLORS.findIndex((_, index) => !used.includes(index));
      colors[path] = free >= 0 ? free : used.length % COLORS.length;
      this.save();
    }
  }

  /** The CSS color of an entry: that of its main central question. */
  color(path: string | undefined): string {
    const index = path === undefined ? undefined : this.state.colors[path];
    return index === undefined ? 'var(--text-faint)' : `var(--color-${COLORS[index % COLORS.length]})`;
  }

  isNew(path: string): boolean {
    const entry = this.log.entries.get(path);
    return !!entry && this.state.viewed[path] !== entry.version;
  }

  see(path: string): void {
    const entry = this.log.entries.get(path);
    if (!entry || this.state.viewed[path] === entry.version) return;
    this.state.viewed[path] = entry.version; this.save();
  }

  save(): void {
    if (this.saving) return;
    this.saving = setTimeout(() => { void this.flush(); }, 1000);
  }

  async flush(): Promise<void> {
    if (!this.saving) return;
    clearTimeout(this.saving); this.saving = undefined;
    await this.app.vault.adapter.write(this.file, JSON.stringify(this.state)).catch(() => undefined);
  }

  note(path: string): TFile | undefined {
    const file = this.app.vault.getAbstractFileByPath(path);
    return file instanceof TFile ? file : undefined;
  }
}

function yaml(text: string): Record<string, unknown> {
  try { const value: unknown = parseYaml(text); return isRecord(value) ? value : {}; }
  catch { return {}; }
}
