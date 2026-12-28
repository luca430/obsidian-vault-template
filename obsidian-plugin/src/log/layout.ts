/** Where cards stand. A card never moves by itself: new ones find a free place near what
 * they connect to, and only an explicit rearrangement moves the others. */

export interface Point { x: number; y: number }
// `group` only where cards stand by question: the question they were placed for.
export interface Place extends Point { pinned?: boolean; group?: string }
export type Places = Record<string, Place>;
export interface Tie { a: string; b: string }

// The size of a card, and the grid of cards: the gaps show a line with its arrow and its label.
// Both follow the settings, through `setSizes`.
export const CARD = { width: 200, height: 76 };
export const CELL = { x: 360, y: 190 };
export function setSizes(sizes: { cardWidth: number; cardHeight: number; gapX: number; gapY: number }): void {
  CARD.width = sizes.cardWidth; CARD.height = sizes.cardHeight;
  CELL.x = sizes.cardWidth + sizes.gapX; CELL.y = sizes.cardHeight + sizes.gapY;
}
// The grid of states saved before the grid itself was saved with them.
export const FIRST_CELL = { x: 250, y: 126 };

const taken = (places: Iterable<Point>, point: Point): boolean => {
  for (const other of places) {
    if (Math.abs(other.x - point.x) < CELL.x - 10 && Math.abs(other.y - point.y) < CELL.y - 10) return true;
  }
  return false;
};

/** The free grid point nearest to where a card would like to be. */
export function freeNear(places: Point[], wanted: Point): Point {
  const column = Math.round(wanted.x / CELL.x), row = Math.round(wanted.y / CELL.y);
  for (let ring = 0; ; ring++) {
    let best: Point | undefined, distance = Infinity;
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const point = { x: (column + dx) * CELL.x, y: (row + dy) * CELL.y };
        const away = Math.hypot(point.x - wanted.x, point.y - wanted.y);
        if (away < distance && !taken(places, point)) { best = point; distance = away; }
      }
    }
    if (best) return best;
  }
}

function neighbours(ties: Tie[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const { a, b } of ties) {
    result.set(a, [...result.get(a) ?? [], b]); result.set(b, [...result.get(b) ?? [], a]);
  }
  return result;
}

const mean = (points: Point[]): Point => ({
  x: points.reduce((sum, p) => sum + p.x, 0) / points.length, y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
});

/** Adds a place for every card without one; existing places are returned untouched. */
export function placeNew(existing: Places, cards: { path: string; group: string }[], ties: Tie[]): Places {
  const present = new Set(cards.map(card => card.path));
  const places: Places = Object.fromEntries(Object.entries(existing).filter(([path]) => present.has(path)));
  const linked = neighbours(ties.filter(tie => present.has(tie.a) && present.has(tie.b)));
  const missing = new Map(cards.filter(card => !places[card.path]).map(card => [card.path, card.group]));
  if (!missing.size) return places;
  const group = new Map(cards.map(card => [card.path, card.group]));
  const near = (path: string) => (linked.get(path) ?? []).filter(other => places[other]);
  while (missing.size) {
    // The card that knows most about its place goes first; then the best connected one.
    const [path] = [...missing.keys()].sort((a, b) => near(b).length - near(a).length
      || (linked.get(b)?.length ?? 0) - (linked.get(a)?.length ?? 0) || a.localeCompare(b));
    const around = near(path).map(other => places[other]);
    const all = Object.values(places);
    const same = Object.keys(places).filter(other => group.get(other) === missing.get(path)).map(other => places[other]);
    let wanted: Point = { x: 0, y: 0 };
    if (around.length) wanted = mean(around);
    else if (same.length) wanted = mean(same);
    // A new, unrelated group starts to the right of everything.
    else if (all.length) wanted = { x: Math.max(...all.map(p => p.x)) + 2 * CELL.x, y: mean(all).y };
    places[path] = freeNear(all, wanted);
    missing.delete(path);
  }
  return places;
}

/** A full rearrangement, on request: connected cards are drawn together; pinned ones stay. */
export function arrange(existing: Places, cards: { path: string; group: string }[], ties: Tie[]): Places {
  const start = placeNew(Object.fromEntries(Object.entries(existing).filter(([, place]) => place.pinned)), cards, ties);
  const paths = cards.map(card => card.path).sort();
  const present = new Set(paths), group = new Map(cards.map(card => [card.path, card.group]));
  const points = new Map(paths.map(path => [path, { x: start[path].x, y: start[path].y }]));
  const links = ties.filter(tie => present.has(tie.a) && present.has(tie.b));
  const steps = paths.length > 400 ? 60 : 200;
  // In proportion to the grid, so that a wider one gives the same picture, only larger.
  const push = 0.00384 * CELL.x ** 3, reach = 0.24 * CELL.x;
  for (let step = 0; step < steps; step++) {
    const moves = new Map(paths.map(path => [path, { x: 0, y: 0 }]));
    for (let i = 0; i < paths.length; i++) {
      for (let j = i + 1; j < paths.length; j++) {
        const p = points.get(paths[i])!, q = points.get(paths[j])!;
        const dx = p.x - q.x || (i - j) * 0.1, dy = p.y - q.y || 0.1;
        const distance = Math.max(40, Math.hypot(dx, dy));
        // Every card pushes the others away; cards of one group are held together loosely.
        const force = push / (distance * distance) - (group.get(paths[i]) && group.get(paths[i]) === group.get(paths[j]) ? distance / 4000 : distance / 20000);
        const x = dx / distance * force, y = dy / distance * force;
        moves.get(paths[i])!.x += x; moves.get(paths[i])!.y += y;
        moves.get(paths[j])!.x -= x; moves.get(paths[j])!.y -= y;
      }
    }
    for (const { a, b } of links) {
      const p = points.get(a)!, q = points.get(b)!;
      const distance = Math.hypot(p.x - q.x, p.y - q.y) || 1, pull = (distance - CELL.x) * 0.06;
      const x = (p.x - q.x) / distance * pull, y = (p.y - q.y) / distance * pull;
      moves.get(a)!.x -= x; moves.get(a)!.y -= y; moves.get(b)!.x += x; moves.get(b)!.y += y;
    }
    const limit = reach * (1 - step / steps) + 2;
    for (const path of paths) {
      if (existing[path]?.pinned) continue;
      const move = moves.get(path)!, size = Math.hypot(move.x, move.y) || 1, scale = Math.min(size, limit) / size;
      const point = points.get(path)!;
      point.x += move.x * scale; point.y += move.y * scale;
    }
  }
  const result: Places = {};
  for (const path of paths) if (existing[path]?.pinned) result[path] = existing[path];
  const degree = neighbours(links);
  for (const path of paths.filter(path => !result[path]).sort((a, b) => (degree.get(b)?.length ?? 0) - (degree.get(a)?.length ?? 0) || a.localeCompare(b))) {
    result[path] = freeNear(Object.values(result), points.get(path)!);
  }
  return result;
}

type Card = { path: string; group: string };

/** The groups in an order that keeps strongly connected ones close; cards without a question last. */
function groupOrder(groups: Map<string, string[]>, ties: Tie[], group: Map<string, string>): string[] {
  const between = new Map<string, number>(), pair = (a: string, b: string) => [a, b].sort().join('\n');
  for (const { a, b } of ties) {
    const key = pair(group.get(a) ?? '', group.get(b) ?? '');
    between.set(key, (between.get(key) ?? 0) + 1);
  }
  const left = [...groups.keys()].filter(Boolean).sort((a, b) => groups.get(b)!.length - groups.get(a)!.length || a.localeCompare(b));
  const order: string[] = [];
  while (left.length) {
    const bonds = left.map(name => order.length ? between.get(pair(name, order[order.length - 1])) ?? 0 : 0);
    order.push(...left.splice(bonds.indexOf(Math.max(...bonds)), 1));
  }
  return groups.has('') ? [...order, ''] : order;
}

/** One block of cards per group, side by side with a free row and column between them; pinned cards stay. */
export function arrangeGroups(existing: Places, cards: Card[], ties: Tie[]): Places {
  const result: Places = {}, group = new Map(cards.map(card => [card.path, card.group]));
  for (const { path, group } of cards) if (existing[path]?.pinned) result[path] = { ...existing[path], group };
  const links = ties.filter(tie => group.has(tie.a) && group.has(tie.b)), linked = neighbours(links);
  const degree = (path: string) => linked.get(path)?.length ?? 0;
  const groups = new Map<string, string[]>();
  for (const { path, group } of cards) if (!result[path]) groups.set(group, [...groups.get(group) ?? [], path]);
  // Blocks, and all of them together, are wider than high, as a window is.
  const columns = (count: number) => Math.max(1, Math.round(Math.sqrt(count * 1.5 * CELL.y / CELL.x)));
  const blocks = groupOrder(groups, links, group).map(name => {
    const members = groups.get(name)!, width = columns(members.length);
    return { name, members, width, height: Math.ceil(members.length / width) };
  });
  // Blocks of different heights leave some room unused, which the factor allows for.
  const widest = Math.max(columns(1.4 * blocks.reduce((sum, block) => sum + (block.width + 1) * (block.height + 1), 0)), ...blocks.map(block => block.width + 1));
  let column = 0, row = 0, tallest = 0;
  for (const { name, members, width, height } of blocks) {
    if (column && column + width > widest) { column = 0; row += tallest + 1; tallest = 0; }
    const free = members.map((_, index): Point => ({ x: (column + index % width) * CELL.x, y: (row + Math.floor(index / width)) * CELL.y }));
    // The best connected card first; each next one where it is closest to what it connects to.
    for (const path of [...members].sort((a, b) => degree(b) - degree(a) || a.localeCompare(b))) {
      const around = (linked.get(path) ?? []).flatMap(other => result[other] ?? []);
      const far = (point: Point) => around.reduce((sum, other) => sum + Math.hypot(point.x - other.x, point.y - other.y), 0);
      const best = free.reduce((best, point) => far(point) < far(best) ? point : best);
      free.splice(free.indexOf(best), 1);
      result[path] = { ...freeNear(Object.values(result), best), group: name };
    }
    column += width + 1; tallest = Math.max(tallest, height);
  }
  // Two cards of a block change places when that makes their lines shorter.
  const length = (path: string) => (linked.get(path) ?? []).reduce((sum, other) => sum + Math.hypot(result[path].x - result[other].x, result[path].y - result[other].y), 0);
  for (let round = 0, better = true; better && round < 5; round++) {
    better = false;
    for (const { members } of blocks) {
      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) {
          const [a, b] = [members[i], members[j]], before = length(a) + length(b);
          [result[a], result[b]] = [result[b], result[a]];
          if (length(a) + length(b) < before - 1) better = true; else [result[a], result[b]] = [result[b], result[a]];
        }
      }
    }
  }
  return result;
}

/** Adds new cards to the area of their question, also those that got another question; no other card moves. */
export function placeGrouped(existing: Places, cards: Card[], ties: Tie[]): Places {
  const places: Places = {};
  for (const { path, group } of cards) {
    const place = existing[path];
    if (place && (place.group === group || place.pinned)) places[path] = place.group === group ? place : { ...place, group };
  }
  if (!Object.keys(places).length) return arrangeGroups({}, cards, ties);
  for (const { path, group } of cards.filter(card => !places[card.path]).sort((a, b) => a.path.localeCompare(b.path))) {
    const all = Object.values(places), same = all.filter(place => place.group === group), loose = same.filter(place => !place.pinned);
    const wanted = same.length ? mean(loose.length ? loose : same) : { x: Math.max(...all.map(p => p.x)) + 2 * CELL.x, y: Math.min(...all.map(p => p.y)) };
    places[path] = { ...freeNear(all, wanted), group };
  }
  return places;
}
