/** How each relation is drawn. The network and its legend both use these shapes. */
import { CARD, Point } from './layout';
import { Connection } from './model';

const SVG = 'http://www.w3.org/2000/svg';

// In the order of the legend; '' is a link without a stated relation.
export const LINES: [relation: string, meaning: string][] = [
  ['applies', 'applies'], ['special case of', 'special case of'], ['supports', 'supports'],
  ['contradicts', 'contradicts'], ['same idea as', 'same idea as'], ['', 'mentions'],
];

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

export interface Shape { line: string; head: string }
/** The paths of one line. The head is separate, so that dashes do not break it up. */
export function shape(relation: string, way: Route): Shape {
  const { start, pull, end } = way, center = middle(way);
  // A point `ahead` of an origin in the direction a → b, and `aside` from it.
  const from = (a: Point, b: Point) => {
    const angle = Math.atan2(b.y - a.y, b.x - a.x), cos = Math.cos(angle), sin = Math.sin(angle);
    return (origin: Point, ahead: number, aside: number) => `${round(origin.x + ahead * cos - aside * sin)} ${round(origin.y + ahead * sin + aside * cos)}`;
  };
  const whole = from(start, end), tip = from(pull, end);
  const line = (aside = 0) => `M ${whole(start, 0, aside)} Q ${whole(pull, 0, aside)} ${whole(end, 0, aside)}`;
  switch (relation) {
    case 'applies': return { line: line(), head: `M ${tip(end, -12, 7)} L ${tip(end, 0, 0)} L ${tip(end, -12, -7)}` };
    case 'special case of': case 'supports': return { line: line(), head: `M ${tip(end, -15, 8)} L ${tip(end, 0, 0)} L ${tip(end, -15, -8)} Z` };
    case 'contradicts': return { line: line(), head: `M ${whole(center, -6, -6)} L ${whole(center, 6, 6)} M ${whole(center, -6, 6)} L ${whole(center, 6, -6)}` };
    case 'same idea as': return { line: `${line(-3)} ${line(3)}`, head: '' };
    default: return { line: line(), head: '' };
  }
}
const round = (value: number): number => Math.round(value * 100) / 100;

/** An empty line of a relation; `reshape` puts it somewhere. */
export function lineGroup(relation: string): SVGGElement {
  const group = document.createElementNS(SVG, 'g');
  group.classList.add('research-log-line', relation ? `is-${relation.replace(/ /g, '-')}` : 'is-mention');
  // The wide transparent line is what the pointer can hit.
  for (const part of ['hit', 'shown', 'head']) {
    const path = document.createElementNS(SVG, 'path');
    path.classList.add(`research-log-line-${part}`); group.appendChild(path);
  }
  return group;
}

export function reshape(group: SVGGElement, relation: string, way: Route): void {
  const { line, head } = shape(relation, way);
  const [hit, shown, tip] = Array.from(group.querySelectorAll('path'));
  hit?.setAttribute('d', shape('', way).line);
  shown?.setAttribute('d', line); tip?.setAttribute('d', head);
}

/** Explains the lines; it folds away and stays as the user left it. */
export function legend(parent: HTMLElement, open: boolean, toggled: (open: boolean) => void): void {
  const box = parent.createEl('details', { cls: 'research-log-legend' });
  box.open = open;
  box.createEl('summary', { text: 'Legend' });
  box.addEventListener('toggle', () => toggled(box.open));
  for (const [relation, meaning] of LINES) {
    const row = box.createDiv({ cls: 'research-log-legend-row' });
    const svg = document.createElementNS(SVG, 'svg');
    for (const [name, value] of [['width', '56'], ['height', '18'], ['viewBox', '0 0 56 18'], ['aria-hidden', 'true']]) svg.setAttribute(name, value);
    const group = lineGroup(relation);
    reshape(group, relation, direct({ x: 2, y: 9 }, { x: 54, y: 9 }));
    svg.appendChild(group); row.appendChild(svg);
    row.createEl('span', { text: meaning });
  }
  box.createEl('small', { text: 'Read along the arrow: A → B means “A applies B”.' });
}
