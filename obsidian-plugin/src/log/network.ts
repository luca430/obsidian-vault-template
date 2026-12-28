import { setIcon } from 'obsidian';
import { activate } from '../dom';
import { badges } from './catalogue';
import { LogStore } from './index';
import { CARD, Place, Point, arrange, placeNew } from './layout';
import { Edge, Entry, KINDS, RELATIONS, mainConnection, matching } from './model';

const SVG = 'http://www.w3.org/2000/svg';
const zooms = { min: 0.15, max: 2 };
const center = (place: Point): Point => ({ x: place.x + CARD.width / 2, y: place.y + CARD.height / 2 });

/** Where a line from inside a card leaves its border. */
export function border(from: Point, to: Point): Point {
  const dx = to.x - from.x, dy = to.y - from.y;
  if (!dx && !dy) return from;
  const scale = Math.min(dx ? (CARD.width / 2 + 4) / Math.abs(dx) : Infinity, dy ? (CARD.height / 2 + 4) / Math.abs(dy) : Infinity, 0.5);
  return { x: from.x + dx * scale, y: from.y + dy * scale };
}

/** Network Mode: entries as cards that stay where they are, joined by the written links. */
export class Network {
  private stage: HTMLElement;
  private world: HTMLElement;
  private svg: SVGSVGElement;
  private cards = new Map<string, HTMLElement>();
  private lines = new Map<string, SVGGElement>();
  private edges: Edge[] = [];
  private entries: Entry[] = [];

  constructor(
    el: HTMLElement, private store: LogStore,
    private select: (path: string) => void, private selectEdge: (edge: Edge) => void, private selectedEdge: () => string | undefined,
    confirmArrange: (proceed: () => void) => void,
  ) {
    this.stage = el.createDiv({ cls: 'research-log-stage' });
    this.world = this.stage.createDiv({ cls: 'research-log-world' });
    this.svg = document.createElementNS(SVG, 'svg');
    this.svg.classList.add('research-log-lines');
    this.world.appendChild(this.svg);
    const tools = el.createDiv({ cls: 'research-log-zoom' });
    for (const [icon, label, action] of [
      ['plus', 'Zoom in', () => this.zoom(1.25)], ['minus', 'Zoom out', () => this.zoom(0.8)],
      ['maximize', 'Show everything', () => this.fit()],
      ['layout-grid', 'Rearrange all cards', () => confirmArrange(() => this.rearrange())],
    ] as [string, string, () => void][]) {
      const button = tools.createEl('button', { cls: 'clickable-icon' });
      button.setAttribute('aria-label', label); setIcon(button, icon);
      button.addEventListener('click', action);
    }
    this.pan();
    this.draw();
  }

  /** Redraws after a change of notes, filters or selection; cards do not move. */
  draw(): void {
    const { state, log } = this.store;
    this.entries = [...log.entries.values()].filter(entry => entry.kind !== 'question');
    const shown = new Set(this.entries.map(entry => entry.path));
    this.edges = log.edges.filter(edge => shown.has(edge.a) && shown.has(edge.b));
    const before = Object.keys(state.places).length;
    // Places of notes that are absent for a moment, as while syncing, are kept.
    state.places = { ...state.places, ...placeNew(state.places, this.groups(), this.edges) };
    if (Object.keys(state.places).length !== before) this.store.save();
    const focused = [...this.cards].find(([, card]) => card === document.activeElement)?.[0];
    for (const card of this.cards.values()) card.remove();
    for (const line of this.lines.values()) line.remove();
    this.cards.clear(); this.lines.clear();
    const matches = new Set(matching(log, state.filters, state.viewed).map(entry => entry.path));
    for (const edge of this.edges) this.line(edge, matches);
    for (const entry of this.entries) this.card(entry, matches.has(entry.path));
    if (focused) this.cards.get(focused)?.focus({ preventScroll: true });
    this.highlight();
    if (state.camera) this.apply(); else this.fit();
  }

  private groups(): { path: string; group: string }[] {
    return this.entries.map(entry => ({ path: entry.path, group: entry.investigations[0] ?? '' }));
  }

  private place(path: string): Place { return this.store.state.places[path]; }

  private card(entry: Entry, matches: boolean): void {
    const card = this.world.createDiv({ cls: `research-log-card is-${entry.status ?? entry.kind}${matches ? '' : ' is-dimmed'}` });
    card.style.setProperty('--entry-color', this.store.color(entry.investigations[0]));
    card.style.width = `${CARD.width}px`; card.style.height = `${CARD.height}px`;
    const head = card.createDiv({ cls: 'research-log-card-head' });
    setIcon(head.createEl('span', { cls: 'research-log-icon', title: KINDS[entry.kind].label }), KINDS[entry.kind].icon);
    head.createEl('span', { text: entry.label, cls: 'research-log-card-label' });
    badges(head, this.store, entry);
    card.createDiv({ cls: 'research-log-card-title', text: entry.title === entry.label ? KINDS[entry.kind].label : entry.title });
    this.move(card, this.place(entry.path));
    this.cards.set(entry.path, card);
    this.drag(card, entry);
    card.setAttribute('role', 'button'); card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', `${KINDS[entry.kind].label}: ${entry.title}`);
    card.addEventListener('keydown', event => { if (event.key === 'Enter') this.select(entry.path); });
    card.addEventListener('pointerenter', () => this.highlight(entry.path));
    card.addEventListener('pointerleave', () => this.highlight());
  }

  private move(card: HTMLElement, place: Point): void { card.style.transform = `translate(${place.x}px, ${place.y}px)`; }

  private line(edge: Edge, matches: Set<string>): void {
    const main = mainConnection(edge);
    const group = document.createElementNS(SVG, 'g');
    group.classList.add('research-log-line', main.relation ? `is-${main.relation.replace(/ /g, '-')}` : 'is-mention');
    if (!matches.has(edge.a) || !matches.has(edge.b)) group.classList.add('is-dimmed');
    // The wide transparent line is what the pointer can hit.
    for (const cls of ['research-log-line-hit', 'research-log-line-shown']) {
      const path = document.createElementNS(SVG, 'path');
      path.classList.add(cls); group.appendChild(path);
    }
    const label = document.createElementNS(SVG, 'text');
    label.textContent = `${main.relation || 'mentions'}${edge.connections.length > 1 ? ` +${edge.connections.length - 1}` : ''}`;
    group.appendChild(label);
    const names = [main.source, main.target].map(path => this.store.log.entries.get(path)?.label ?? path);
    activate(group, `${names[0]} ${main.relation || 'mentions'} ${names[1]}`, () => this.selectEdge(edge));
    this.lines.set(edge.key, group);
    this.svg.appendChild(group);
    this.drawLine(edge);
  }

  private drawLine(edge: Edge): void {
    const main = mainConnection(edge), group = this.lines.get(edge.key);
    if (!group) return;
    const from = center(this.place(main.source)), to = center(this.place(main.target));
    const start = border(from, to), end = border(to, from);
    const directed = main.relation in RELATIONS && !['contradicts', 'same idea as'].includes(main.relation);
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const side = (turn: number) => `${end.x - 9 * Math.cos(angle + turn)} ${end.y - 9 * Math.sin(angle + turn)}`;
    const straight = `M ${start.x} ${start.y} L ${end.x} ${end.y}`;
    const [hit, shown] = Array.from(group.querySelectorAll('path'));
    hit?.setAttribute('d', straight);
    shown?.setAttribute('d', directed ? `${straight} M ${side(0.45)} L ${end.x} ${end.y} L ${side(-0.45)}` : straight);
    const label = group.querySelector('text');
    label?.setAttribute('x', String((start.x + end.x) / 2)); label?.setAttribute('y', String((start.y + end.y) / 2 - 5));
  }

  /** Emphasizes the selected or hovered entry with what it connects to. */
  private highlight(hovered?: string): void {
    const focus = hovered ?? this.store.state.selected, edge = hovered ? undefined : this.selectedEdge();
    const near = new Set<string>();
    for (const item of this.edges) {
      const on = edge ? item.key === edge : item.a === focus || item.b === focus;
      this.lines.get(item.key)?.classList.toggle('is-near', on);
      if (on) { near.add(item.a); near.add(item.b); }
    }
    for (const [path, card] of this.cards) {
      card.classList.toggle('is-selected', !edge && path === this.store.state.selected);
      card.classList.toggle('is-near', near.has(path));
    }
  }

  private drag(card: HTMLElement, entry: Entry): void {
    card.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.stopPropagation();
      const start = { x: event.clientX, y: event.clientY }, origin = { ...this.place(entry.path) };
      let moved = false;
      card.setPointerCapture(event.pointerId);
      const move = (next: PointerEvent) => {
        const zoom = this.store.state.camera?.zoom ?? 1;
        const dx = next.clientX - start.x, dy = next.clientY - start.y;
        if (!moved && Math.hypot(dx, dy) < 5) return;
        moved = true;
        // A card put somewhere by hand stays there, also when the others are rearranged.
        this.store.state.places[entry.path] = { x: origin.x + dx / zoom, y: origin.y + dy / zoom, pinned: true };
        this.move(card, this.place(entry.path));
        for (const edge of this.edges) if (edge.a === entry.path || edge.b === entry.path) this.drawLine(edge);
      };
      const end = (last: PointerEvent) => {
        card.removeEventListener('pointermove', move);
        card.removeEventListener('pointerup', end); card.removeEventListener('pointercancel', end);
        if (moved) this.store.save(); else if (last.type === 'pointerup') this.select(entry.path);
      };
      card.addEventListener('pointermove', move);
      card.addEventListener('pointerup', end); card.addEventListener('pointercancel', end);
    });
  }

  private pan(): void {
    this.stage.addEventListener('pointerdown', event => {
      if (event.button !== 0 || (event.target as Element).closest?.('.research-log-line')) return;
      const start = { x: event.clientX, y: event.clientY }, camera = { ...this.camera() };
      this.stage.setPointerCapture(event.pointerId);
      const move = (next: PointerEvent) => {
        this.store.state.camera = { ...camera, x: camera.x + next.clientX - start.x, y: camera.y + next.clientY - start.y };
        this.apply();
      };
      const end = () => {
        this.stage.removeEventListener('pointermove', move);
        this.stage.removeEventListener('pointerup', end); this.stage.removeEventListener('pointercancel', end);
        this.store.save();
      };
      this.stage.addEventListener('pointermove', move);
      this.stage.addEventListener('pointerup', end); this.stage.addEventListener('pointercancel', end);
    });
    this.stage.addEventListener('wheel', event => {
      event.preventDefault();
      const box = this.stage.getBoundingClientRect();
      this.zoom(Math.exp(-event.deltaY * (event.deltaMode ? 0.05 : 0.0015)), { x: event.clientX - box.left, y: event.clientY - box.top });
    }, { passive: false });
  }

  private camera(): { x: number; y: number; zoom: number } { return this.store.state.camera ?? { x: 0, y: 0, zoom: 1 }; }

  private apply(): void {
    const { x, y, zoom } = this.camera();
    this.world.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    this.stage.classList.toggle('is-far', zoom < 0.45);
  }

  /** Zoom around a point of the window, by default its middle. */
  private zoom(factor: number, at: Point = { x: this.stage.clientWidth / 2, y: this.stage.clientHeight / 2 }): void {
    const camera = this.camera(), zoom = Math.min(zooms.max, Math.max(zooms.min, camera.zoom * factor));
    const ratio = zoom / camera.zoom;
    this.store.state.camera = { zoom, x: at.x - (at.x - camera.x) * ratio, y: at.y - (at.y - camera.y) * ratio };
    this.apply(); this.store.save();
  }

  fit(): void {
    const places = this.entries.map(entry => this.place(entry.path));
    const { clientWidth: width, clientHeight: height } = this.stage;
    if (!places.length || !width || !height) { this.apply(); return; }
    const left = Math.min(...places.map(p => p.x)) - 40, right = Math.max(...places.map(p => p.x)) + CARD.width + 40;
    const top = Math.min(...places.map(p => p.y)) - 40, bottom = Math.max(...places.map(p => p.y)) + CARD.height + 40;
    const zoom = Math.max(zooms.min, Math.min(1, width / (right - left), height / (bottom - top)));
    this.store.state.camera = { zoom, x: (width - (left + right) * zoom) / 2, y: (height - (top + bottom) * zoom) / 2 };
    this.apply(); this.store.save();
  }

  /** Bring an entry chosen elsewhere into view, without zooming. */
  reveal(path: string): void {
    const place = this.place(path), { clientWidth: width, clientHeight: height } = this.stage;
    if (!place || !width) return;
    const { x, y, zoom } = this.camera(), middle = center(place);
    const seen = { x: middle.x * zoom + x, y: middle.y * zoom + y };
    if (seen.x > 60 && seen.y > 40 && seen.x < width - 60 && seen.y < height - 40) return;
    this.store.state.camera = { zoom, x: width / 2 - middle.x * zoom, y: height / 2 - middle.y * zoom };
    this.apply(); this.store.save();
  }

  private rearrange(): void {
    this.store.state.places = { ...this.store.state.places, ...arrange(this.store.state.places, this.groups(), this.edges) };
    this.store.state.camera = undefined;
    this.store.save(); this.draw();
  }
}
