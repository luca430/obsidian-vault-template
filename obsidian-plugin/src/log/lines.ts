/** How each relation is drawn. The network, its legend and the settings all use these shapes. */
import { CARD, Point } from './layout';
import { LineLook, Look, css } from './look';
import { Connection } from './model';
import { LINES } from './relations';

const SVG = 'http://www.w3.org/2000/svg';

export interface Drawn { from: string; to: string; relation: string }
/** A connection in the direction it is drawn. “A generalizes B” and “B special case of A”
 * say the same, so both point to the more general entry and read along the arrow. */
export function drawn({ source, target, relation }: Connection): Drawn {
  return relation === 'generalizes' ? { from: target, to: source, relation: 'special case of' } : { from: source, to: target, relation };
}

/** A curve from start to end, pulled towards `pull`; a straight line when that is midway. */
export interface Route { start: Point; pull: Point; end: Point }
export const midway = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const direct = (start: Point, end: Point): Route => ({ start, pull: midway(start, end), end });
const along = ({ start, pull, end }: Route, t: number): Point => ({
  x: (1 - t) ** 2 * start.x + 2 * t * (1 - t) * pull.x + t ** 2 * end.x, y: (1 - t) ** 2 * start.y + 2 * t * (1 - t) * pull.y + t ** 2 * end.y,
});
export const middle = (route: Route): Point => along(route, 0.5);

/** Where a line from inside a card leaves its border. */
export function border(from: Point, to: Point): Point {
  const dx = to.x - from.x, dy = to.y - from.y;
  if (!dx && !dy) return from;
  const scale = Math.min(dx ? (CARD.width / 2 + 4) / Math.abs(dx) : Infinity, dy ? (CARD.height / 2 + 4) / Math.abs(dy) : Infinity, 0.5);
  return { x: from.x + dx * scale, y: from.y + dy * scale };
}

/** The way between two cards, given by their centers. It bends around a card that stands
 * between them: a line that passes behind a card looks like a link to that card. */
export function route(from: Point, to: Point, others: Point[]): Route {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const straight = direct(border(from, to), border(to, from));
  if (!length) return straight;
  const side = { x: -(to.y - from.y) / length, y: (to.x - from.x) / length };
  const crossed = (way: Route) => others.filter(card => {
    for (let step = 1; step < 32; step++) {
      const point = along(way, step / 32);
      if (Math.abs(point.x - card.x) < CARD.width / 2 + 6 && Math.abs(point.y - card.y) < CARD.height / 2 + 6) return true;
    }
    return false;
  }).length;
  let best = straight, fewest = crossed(straight);
  // Twice the distance the middle has to move to pass beside a card on the line.
  const bend = CARD.width * Math.abs(side.x) + CARD.height * Math.abs(side.y) + 50;
  for (const size of [bend, -bend, 1.6 * bend, -1.6 * bend]) {
    if (!fewest) break;
    const center = midway(from, to), pull = { x: center.x + side.x * size, y: center.y + side.y * size };
    const way = { start: border(from, pull), pull, end: border(to, pull) }, count = crossed(way);
    if (count < fewest) { best = way; fewest = count; }
  }
  return best;
}

/** Values in order, moved as little as possible to stand `gap` apart within ±half. */
function apart(wanted: number[], gap: number, half: number): number[] {
  // Neighbours that would stand too close share the mean of what they want.
  const blocks: { sum: number; count: number }[] = [];
  wanted.forEach((value, index) => {
    let block = { sum: value - index * gap, count: 1 };
    for (let last = blocks.at(-1); last && last.sum / last.count > block.sum / block.count; last = blocks.at(-1)) {
      block = { sum: block.sum + last.sum, count: block.count + last.count }; blocks.pop();
    }
    blocks.push(block);
  });
  const first = blocks.flatMap(({ sum, count }) => Array<number>(count).fill(sum / count));
  return first.map((value, index) => Math.min(half - (wanted.length - 1) * gap, Math.max(-half, value)) + index * gap);
}

/** Lines that reach the same side of a card get places of their own there, in the order in
 * which they arrive, so that their arrows can be told apart. Cards are given by their centers. */
export function spread(lines: { from: Point; to: Point; way: Route }[]): Route[] {
  const sides = new Map<string, { line: number; end: 'start' | 'end'; card: Point; axis: 'x' | 'y' }[]>();
  const ways = lines.map(({ way }) => ({ ...way }));
  lines.forEach(({ from, to, way }, line) => {
    for (const [end, card] of [['start', from], ['end', to]] as const) {
      const dx = (way[end].x - card.x) / (CARD.width / 2 + 4), dy = (way[end].y - card.y) / (CARD.height / 2 + 4);
      const axis = Math.abs(dy) >= Math.abs(dx) ? 'x' : 'y';
      const key = `${card.x} ${card.y} ${axis} ${Math.sign(axis === 'x' ? dy : dx)}`;
      sides.set(key, [...sides.get(key) ?? [], { line, end, card, axis }]);
    }
  });
  for (const side of sides.values()) {
    if (side.length < 2) continue;
    const { card, axis } = side[0], half = (axis === 'x' ? CARD.width : CARD.height) / 2 - 8;
    const at = ({ line, end }: { line: number; end: 'start' | 'end' }) => lines[line].way[end][axis] - card[axis];
    side.sort((a, b) => at(a) - at(b) || a.line - b.line);
    apart(side.map(at), Math.min(22, 2 * half / (side.length - 1)), half).forEach((value, index) => {
      const { line, end } = side[index];
      ways[line][end] = { ...ways[line][end], [axis]: card[axis] + value };
    });
  }
  return ways.map((way, line) => {
    const { start, pull, end } = lines[line].way, center = midway(start, end);
    return pull.x === center.x && pull.y === center.y ? direct(way.start, way.end) : way;
  });
}

/** Where the labels of lines shown together stand: at the middle, or beside it when another is there. */
export function labels(ways: Route[]): Point[] {
  const placed: Point[] = [];
  for (const way of ways) {
    const spots = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].map(part => along(way, part));
    placed.push(spots.find(spot => placed.every(other => Math.abs(spot.x - other.x) > 110 || Math.abs(spot.y - other.y) > 18)) ?? spots[0]);
  }
  return placed;
}

export interface Shape { line: string; head: string }
/** The paths of one line. The head is separate, so that dashes do not break it up. */
export function shape({ stroke, head }: Pick<LineLook, 'stroke' | 'head'>, way: Route): Shape {
  const { start, pull, end } = way, center = middle(way);
  // A point `ahead` of an origin in the direction a → b, and `aside` from it.
  const from = (a: Point, b: Point) => {
    const angle = Math.atan2(b.y - a.y, b.x - a.x), cos = Math.cos(angle), sin = Math.sin(angle);
    return (origin: Point, ahead: number, aside: number) => `${round(origin.x + ahead * cos - aside * sin)} ${round(origin.y + ahead * sin + aside * cos)}`;
  };
  const whole = from(start, end), tip = from(pull, end);
  const line = (aside = 0) => `M ${whole(start, 0, aside)} Q ${whole(pull, 0, aside)} ${whole(end, 0, aside)}`;
  const heads: Record<LineLook['head'], string> = {
    arrow: `M ${tip(end, -12, 7)} L ${tip(end, 0, 0)} L ${tip(end, -12, -7)}`,
    hollow: `M ${tip(end, -15, 8)} L ${tip(end, 0, 0)} L ${tip(end, -15, -8)} Z`,
    filled: `M ${tip(end, -15, 8)} L ${tip(end, 0, 0)} L ${tip(end, -15, -8)} Z`,
    cross: `M ${whole(center, -6, -6)} L ${whole(center, 6, 6)} M ${whole(center, -6, 6)} L ${whole(center, 6, -6)}`,
    none: '',
  };
  return { line: stroke === 'double' ? `${line(-3)} ${line(3)}` : line(), head: heads[head] };
}
const round = (value: number): number => Math.round(value * 100) / 100;

/** An empty line of a relation; `reshape` puts it somewhere. */
export function lineGroup(relation: string, look: LineLook): SVGGElement {
  const group = document.createElementNS(SVG, 'g');
  group.classList.add('research-log-line', relation ? `is-${relation.replace(/ /g, '-')}` : 'is-mention', `stroke-${look.stroke}`, `head-${look.head}`);
  group.style.setProperty('color', css(look.color));
  // The wide transparent line is what the pointer can hit.
  for (const part of ['hit', 'shown', 'head']) {
    const path = document.createElementNS(SVG, 'path');
    path.classList.add(`research-log-line-${part}`); group.appendChild(path);
  }
  return group;
}

export function reshape(group: SVGGElement, look: LineLook, way: Route): void {
  const { line, head } = shape(look, way);
  const [hit, shown, tip] = Array.from(group.querySelectorAll('path'));
  hit?.setAttribute('d', shape({ stroke: 'solid', head: 'none' }, way).line);
  shown?.setAttribute('d', line); tip?.setAttribute('d', head);
}

/** A short line that shows how a relation looks. */
export function sample(relation: string, look: LineLook): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.classList.add('research-log-sample');
  for (const [name, value] of [['width', '56'], ['height', '18'], ['viewBox', '0 0 56 18'], ['aria-hidden', 'true']]) svg.setAttribute(name, value);
  const group = lineGroup(relation, look);
  reshape(group, look, direct({ x: 2, y: 9 }, { x: 54, y: 9 }));
  svg.appendChild(group);
  return svg;
}

/** What the legend remembers: whether it is unfolded, and the relations not drawn. */
export interface LegendState { legend: boolean; hidden: string[] }

/** Explains lines and marks, and chooses which lines are drawn. It stays as the user left it. */
export function legend(parent: HTMLElement, look: Look, state: LegendState, folded: () => void, chosen: () => void): void {
  const box = parent.createEl('details', { cls: 'research-log-legend' });
  box.open = state.legend;
  const summary = box.createEl('summary');
  // Also said when folded: a missing line must not look like a missing link.
  const title = () => summary.setText(state.hidden.length ? `Legend · ${state.hidden.length} hidden` : 'Legend');
  title();
  box.addEventListener('toggle', () => { if (state.legend !== box.open) { state.legend = box.open; folded(); } });
  for (const [relation, meaning] of LINES) {
    const row = box.createEl('label', { cls: 'research-log-legend-row' });
    const input = row.createEl('input', { type: 'checkbox' });
    input.checked = !state.hidden.includes(relation);
    input.addEventListener('change', () => {
      state.hidden = LINES.map(([key]) => key).filter(key => key === relation ? !input.checked : state.hidden.includes(key));
      title(); chosen();
    });
    row.appendChild(sample(relation, look.lines[relation]));
    row.createEl('span', { text: meaning });
  }
  box.createEl('small', { text: 'Read along the arrow: A → B means “A applies B”.' });
  const marks = box.createDiv({ cls: 'research-log-legend-marks' });
  for (const [cls, text, meaning] of [['research-log-new', '', 'new or changed since you opened it'], ['research-log-badge', '? 2', 'open questions']]) {
    const row = marks.createDiv({ cls: 'research-log-legend-row' });
    row.createEl('span', { cls, text }); row.createEl('span', { text: meaning });
  }
}
