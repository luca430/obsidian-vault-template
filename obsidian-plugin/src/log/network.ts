import { setIcon } from 'obsidian';
import { activate, named } from '../dom';
import { badges } from './catalogue';
import { LogStore } from './index';
import { CARD, HEX, Hex, Point, center, freeNear, hexAt, keyOf, outline } from './hex';
import { Card, Place, Places, arrange, placeNew } from './layout';
import { Drawn, Route, drawn, legend, labels, lineGroup, reshape, route, spread } from './lines';
import { Edge, Entry, KINDS, mainConnection, matching } from './model';
import { arrangeQuestions, placeByQuestion } from './questions';

const SVG = 'http://www.w3.org/2000/svg';
const zooms = { min: 0.15, max: 2 };

/** Network Mode: entries as cards that stay where they are, joined by the written links. */
export class Network {
  private stage: HTMLElement;
  private world: HTMLElement;
  // The hexagons and the tinted regions of the questions, behind everything.
  private ground: SVGSVGElement;
  private areas: SVGElement[] = [];
  private svg: SVGSVGElement;
  private cards = new Map<string, HTMLElement>();
  private lines = new Map<string, SVGGElement>();
  // Every edge, and those with a drawn relation; places never depend on what is hidden.
  private ties: Edge[] = [];
  private edges: Edge[] = [];
  private ways = new Map<string, Drawn & { way: Route }>();
  // The same ways as drawn, with ends apart.
  private final = new Map<string, Route>();
  private entries: Entry[] = [];
  // The entries the filters let through.
  private matches = new Set<string>();

  constructor(
    el: HTMLElement, private store: LogStore,
    private select: (path: string) => void, private selectEdge: (edge: Edge) => void, private selectedEdge: () => string | undefined,
    confirmArrange: (proceed: () => void) => void, private clear: () => void,
  ) {
    this.stage = el.createDiv({ cls: 'research-log-stage' });
    this.world = this.stage.createDiv({ cls: 'research-log-world' });
    this.world.style.setProperty('--research-log-line-width', `${store.look.sizes.thickness}px`);
    this.ground = document.createElementNS(SVG, 'svg'); this.svg = document.createElementNS(SVG, 'svg');
    for (const layer of [this.ground, this.svg]) { layer.classList.add('research-log-lines'); this.world.appendChild(layer); }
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
    legend(el, store.look, store.state, () => store.save(), () => { store.save(); this.draw(); });
    this.pan();
    this.draw();
  }

  /** Redraws after a change of notes, filters or selection; cards do not move. */
  draw(): void {
    const { state, log } = this.store;
    this.entries = [...log.entries.values()].filter(entry => entry.kind !== 'question');
    const shown = new Set(this.entries.map(entry => entry.path));
    this.ties = log.edges.filter(edge => shown.has(edge.a) && shown.has(edge.b));
    this.edges = this.ties.flatMap(edge => {
      const connections = edge.connections.filter(connection => !state.hidden.includes(drawn(connection).relation));
      return connections.length ? [{ ...edge, connections }] : [];
    });
    // Places of notes that are absent for a moment, as while syncing, are kept.
    const before = this.places, placed = (this.byQuestion ? placeByQuestion : placeNew)(before, this.placed(), this.ties);
    if (Object.keys(placed).some(path => placed[path] !== before[path])) { this.places = { ...before, ...placed }; this.store.save(); }
    const focused = [...this.cards].find(([, card]) => card === document.activeElement)?.[0];
    for (const card of this.cards.values()) card.remove();
    for (const line of this.lines.values()) line.remove();
    this.cards.clear(); this.lines.clear(); this.ways.clear(); this.final.clear();
    const matches = this.matches = new Set(matching(log, state.filters, state.viewed).map(entry => entry.path));
    for (const edge of this.edges) this.line(edge, matches);
    this.drawLines();
    this.drawAreas();
    for (const entry of this.entries) this.card(entry, matches.has(entry.path));
    if (focused) this.cards.get(focused)?.focus({ preventScroll: true });
    this.highlight();
    if (state.camera) this.apply(); else this.fit();
  }

  private placed(): Card[] {
    return this.entries.map(entry => ({ path: entry.path, groups: entry.investigations }));
  }

  private get byQuestion(): boolean { return this.store.state.arrange === 'question'; }
  // Each arrangement has its own places, so that trying the other one loses nothing.
  private get places(): Places { return this.byQuestion ? this.store.state.areas : this.store.state.places; }
  private set places(places: Places) { if (this.byQuestion) this.store.state.areas = places; else this.store.state.places = places; }
  private place(path: string): Place { return this.places[path]; }

  /** The ground: a hexagon for each card and, by question, the region of each question. Regions
   * overlap where cards have several questions; their borders run beside each other there.
   * What the filters leave out fades, as its cards do. */
  private drawAreas(): void {
    for (const area of this.areas) area.remove();
    this.areas = [];
    const add = (cls: string, hexes: Hex[], inset: number, shown: boolean, color?: string) => {
      const area = document.createElementNS(SVG, 'path');
      area.classList.add(cls); area.classList.toggle('is-dimmed', !shown); area.setAttribute('d', outline(hexes, inset));
      if (color) area.style.setProperty('--entry-color', color);
      this.ground.appendChild(area); this.areas.push(area);
    };
    const regions = new Map<string, Hex[]>(), bright = new Set<string>(), chosen = this.store.state.filters.investigation;
    for (const { path, groups } of this.placed()) {
      const hex = hexAt(this.place(path));
      if (this.byQuestion) for (const group of groups.length ? groups : ['']) {
        regions.set(group, [...regions.get(group) ?? [], hex]);
        // Of the questions of a card that is shown, only the one looked for stands out.
        if (this.matches.has(path) && (!chosen || group === (chosen === 'none' ? '' : chosen))) bright.add(group);
      }
      add('research-log-cell', [hex], this.byQuestion ? 22 : 4, this.matches.has(path));
    }
    const lanes = new Map<string, number>();
    for (const [question, hexes] of [...regions].sort(([, a], [, b]) => b.length - a.length)) {
      const own = new Set(hexes.map(keyOf)), used = [...lanes].filter(([other]) => regions.get(other)!.some(hex => own.has(keyOf(hex)))).map(([, lane]) => lane);
      let lane = 0;
      while (used.includes(lane)) lane++;
      lanes.set(question, lane);
      add('research-log-area', hexes, 4 + 7 * lane, bright.has(question), this.store.color(question || undefined));
    }
    // The border of a region that stands out is not covered by a faded one.
    for (const area of this.areas) if (!area.classList.contains('is-dimmed')) this.ground.appendChild(area);
  }

  private card(entry: Entry, matches: boolean): void {
    const card = this.world.createDiv({ cls: `research-log-card is-${entry.status ?? entry.kind}${matches ? '' : ' is-dimmed'}` });
    card.style.setProperty('--entry-color', this.store.color(entry.investigations[0]));
    // As many lines of the title as the card has room for.
    card.style.setProperty('--research-log-title-lines', String(Math.max(1, Math.floor((CARD.height - 40) / 16))));
    // The edge of the card has the color of each of its questions.
    if (entry.investigations.length > 1) {
      const part = 100 / entry.investigations.length;
      card.createDiv({ cls: 'research-log-card-edge' }).style.setProperty('background', `linear-gradient(${entry.investigations
        .map((question, index) => `${this.store.color(question)} ${index * part}% ${(index + 1) * part}%`).join(', ')})`);
    }
    card.style.width = `${CARD.width}px`; card.style.height = `${CARD.height}px`;
    const head = card.createDiv({ cls: 'research-log-card-head' });
    setIcon(head.createEl('span', { cls: 'research-log-icon' }), this.store.look.icons[entry.kind]);
    head.createEl('span', { text: entry.label, cls: 'research-log-card-label' });
    badges(head, this.store, entry);
    card.createDiv({ cls: 'research-log-card-title', text: entry.title === entry.label ? KINDS[entry.kind].label : entry.title });
    this.move(card, this.place(entry.path));
    this.cards.set(entry.path, card);
    this.drag(card, entry);
    card.setAttribute('role', 'button'); card.setAttribute('tabindex', '0');
    named(card, `${KINDS[entry.kind].label}: ${entry.title}`);
    card.addEventListener('keydown', event => { if (event.key === 'Enter') this.select(entry.path); });
    card.addEventListener('pointerenter', () => this.highlight({ path: entry.path }));
    card.addEventListener('pointerleave', () => this.highlight());
  }

  private move(card: HTMLElement, place: Point): void { card.style.transform = `translate(${place.x}px, ${place.y}px)`; }

  private line(edge: Edge, matches: Set<string>): void {
    const { from, to, relation } = drawn(mainConnection(edge));
    const group = lineGroup(relation, this.store.look.lines[relation]);
    if (!matches.has(edge.a) || !matches.has(edge.b)) group.classList.add('is-dimmed');
    const label = document.createElementNS(SVG, 'text');
    label.textContent = `${relation || 'mentions'}${edge.connections.length > 1 ? ` +${edge.connections.length - 1}` : ''}`;
    group.appendChild(label);
    const names = [from, to].map(path => this.store.log.entries.get(path)?.label ?? path);
    activate(group, `${names[0]} ${relation || 'mentions'} ${names[1]}`, () => this.selectEdge(edge));
    group.addEventListener('pointerenter', () => this.highlight({ edge: edge.key }));
    group.addEventListener('pointerleave', () => this.highlight());
    this.lines.set(edge.key, group);
    this.svg.appendChild(group);
  }

  /** Puts the lines where the cards are. While a card moves, only its own find a new way. */
  private drawLines(moved?: string): void {
    for (const edge of this.edges) {
      if (moved && edge.a !== moved && edge.b !== moved) continue;
      const line = drawn(mainConnection(edge));
      const others = this.entries.filter(entry => entry.path !== edge.a && entry.path !== edge.b).map(entry => center(this.place(entry.path)));
      this.ways.set(edge.key, { ...line, way: route(center(this.place(line.from)), center(this.place(line.to)), others) });
    }
    const lines = [...this.ways];
    const ways = spread(lines.map(([, { from, to, way }]) => ({ from: center(this.place(from)), to: center(this.place(to)), way })));
    lines.forEach(([key, { relation }], index) => {
      const group = this.lines.get(key);
      if (group) reshape(group, this.store.look.lines[relation], ways[index]);
      this.final.set(key, ways[index]);
    });
    this.placeLabels();
  }

  /** Only emphasized lines show their label, so only those make room for each other. */
  private placeLabels(): void {
    const shown = [...this.lines].filter(([key, line]) => line.classList.contains('is-near') && this.final.has(key));
    labels(shown.map(([key]) => this.final.get(key)!)).forEach((at, index) => {
      const label = shown[index][1].querySelector('text');
      label?.setAttribute('x', String(at.x)); label?.setAttribute('y', String(at.y - 11));
    });
  }

  /** Emphasizes a card with its lines, or a line with its cards: what is pointed at, or else selected. */
  private highlight(hovered?: { path?: string; edge?: string }): void {
    const edge = hovered ? hovered.edge : this.selectedEdge(), focus = hovered ? hovered.path : this.store.state.selected;
    const near = new Set<string>();
    for (const item of this.edges) {
      const on = edge ? item.key === edge : item.a === focus || item.b === focus;
      this.lines.get(item.key)?.classList.toggle('is-near', on);
      if (on) { near.add(item.a); near.add(item.b); }
    }
    // A question stands out with its cards.
    if (!edge && focus && this.byQuestion) for (const { path, groups } of this.placed()) if (groups.includes(focus)) near.add(path);
    // A card without lines stands out alone.
    if (!edge && focus && this.cards.has(focus)) near.add(focus);
    this.world.classList.toggle('has-focus', near.size > 0);
    this.placeLabels();
    // Emphasized lines go on top; one that is already there is not moved under the pointer.
    const raised = [...this.lines.values()].filter(line => line.classList.contains('is-near'));
    const top = new Set<Element>(Array.from(this.svg.children).slice(-raised.length || Infinity));
    if (raised.some(line => !top.has(line))) for (const line of raised) this.svg.appendChild(line);
    for (const [path, card] of this.cards) {
      card.classList.toggle('is-selected', !this.selectedEdge() && path === this.store.state.selected);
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
        this.places[entry.path] = { ...origin, x: origin.x + dx / zoom, y: origin.y + dy / zoom, pinned: true };
        this.move(card, this.place(entry.path));
        this.drawLines(entry.path);
        this.drawAreas();
      };
      const end = (last: PointerEvent) => {
        card.removeEventListener('pointermove', move);
        card.removeEventListener('pointerup', end); card.removeEventListener('pointercancel', end);
        if (moved) {
          // It lands in the hexagon it is over, or the nearest free one.
          const others = this.entries.filter(other => other.path !== entry.path).map(other => this.place(other.path));
          this.places[entry.path] = { ...this.place(entry.path), ...freeNear(others, this.place(entry.path)) };
          this.move(card, this.place(entry.path));
          this.store.save(); this.drawLines(); this.drawAreas();
        } else if (last.type === 'pointerup') this.select(entry.path);
      };
      card.addEventListener('pointermove', move);
      card.addEventListener('pointerup', end); card.addEventListener('pointercancel', end);
    });
  }

  private pan(): void {
    this.stage.addEventListener('pointerdown', event => {
      if (event.button !== 0 || (event.target as Element).closest?.('.research-log-line')) return;
      const start = { x: event.clientX, y: event.clientY }, camera = { ...this.camera() };
      let moved = false;
      this.stage.setPointerCapture(event.pointerId);
      const move = (next: PointerEvent) => {
        if (!moved && Math.hypot(next.clientX - start.x, next.clientY - start.y) < 5) return;
        moved = true;
        this.store.state.camera = { ...camera, x: camera.x + next.clientX - start.x, y: camera.y + next.clientY - start.y };
        this.apply();
      };
      const end = (last: PointerEvent) => {
        this.stage.removeEventListener('pointermove', move);
        this.stage.removeEventListener('pointerup', end); this.stage.removeEventListener('pointercancel', end);
        // A click beside every card and line lets go of the selection.
        if (moved) this.store.save(); else if (last.type === 'pointerup') this.clear();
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
    // Room for the hexagons around the cards.
    const x = HEX.pitch / Math.sqrt(3) - CARD.width / 2 + 10, y = (HEX.pitch - CARD.height) / 2 + 10;
    const left = Math.min(...places.map(p => p.x)) - x, right = Math.max(...places.map(p => p.x)) + CARD.width + x;
    const top = Math.min(...places.map(p => p.y)) - y, bottom = Math.max(...places.map(p => p.y)) + CARD.height + y;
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
    this.places = { ...this.places, ...(this.byQuestion ? arrangeQuestions : arrange)(this.places, this.placed(), this.ties) };
    this.store.state.camera = undefined;
    this.store.save(); this.draw();
  }
}
