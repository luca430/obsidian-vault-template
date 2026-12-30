/** Where cards stand. A card never moves by itself: new ones find a free place near what
 * they connect to, and only an explicit rearrangement moves the others. */

import { HEX, Point, freeNear } from './hex';

// `groups` only where cards stand by question: the questions they were placed for.
export interface Place extends Point { pinned?: boolean; groups?: string[] }
export type Places = Record<string, Place>;
export interface Tie { a: string; b: string }
/** A card with its central questions, the main one first. */
export interface Card { path: string; groups: string[] }
const together = (a: string[], b: string[]): boolean => a.some(group => b.includes(group));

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
export function placeNew(existing: Places, cards: Card[], ties: Tie[]): Places {
  const present = new Set(cards.map(card => card.path));
  const places: Places = Object.fromEntries(Object.entries(existing).filter(([path]) => present.has(path)));
  const linked = neighbours(ties.filter(tie => present.has(tie.a) && present.has(tie.b)));
  const missing = new Map(cards.filter(card => !places[card.path]).map(card => [card.path, card.groups]));
  if (!missing.size) return places;
  const groups = new Map(cards.map(card => [card.path, card.groups]));
  const near = (path: string) => (linked.get(path) ?? []).filter(other => places[other]);
  while (missing.size) {
    // The card that knows most about its place goes first; then the best connected one.
    const [path] = [...missing.keys()].sort((a, b) => near(b).length - near(a).length
      || (linked.get(b)?.length ?? 0) - (linked.get(a)?.length ?? 0) || a.localeCompare(b));
    const around = near(path).map(other => places[other]);
    const all = Object.values(places);
    const same = Object.keys(places).filter(other => together(groups.get(other)!, missing.get(path)!)).map(other => places[other]);
    let wanted: Point = { x: 0, y: 0 };
    if (around.length) wanted = mean(around);
    else if (same.length) wanted = mean(same);
    // A new, unrelated group starts to the right of everything.
    else if (all.length) wanted = { x: Math.max(...all.map(p => p.x)) + 2 * HEX.pitch, y: mean(all).y };
    places[path] = freeNear(all, wanted);
    missing.delete(path);
  }
  return places;
}

/** A full rearrangement, on request: connected cards are drawn together; pinned ones stay. */
export function arrange(existing: Places, cards: Card[], ties: Tie[]): Places {
  const start = placeNew(Object.fromEntries(Object.entries(existing).filter(([, place]) => place.pinned)), cards, ties);
  const paths = cards.map(card => card.path).sort();
  const present = new Set(paths), groups = new Map(cards.map(card => [card.path, card.groups]));
  const points = new Map(paths.map(path => [path, { x: start[path].x, y: start[path].y }]));
  const links = ties.filter(tie => present.has(tie.a) && present.has(tie.b));
  const steps = paths.length > 400 ? 60 : 200;
  // In proportion to the hexagons, so that wider ones give the same picture, only larger.
  const push = 0.00384 * HEX.pitch ** 3, reach = 0.24 * HEX.pitch;
  for (let step = 0; step < steps; step++) {
    const moves = new Map(paths.map(path => [path, { x: 0, y: 0 }]));
    for (let i = 0; i < paths.length; i++) {
      for (let j = i + 1; j < paths.length; j++) {
        const p = points.get(paths[i])!, q = points.get(paths[j])!;
        const dx = p.x - q.x || (i - j) * 0.1, dy = p.y - q.y || 0.1;
        const distance = Math.max(40, Math.hypot(dx, dy));
        // Every card pushes the others away; cards of one group are held together loosely.
        const force = push / (distance * distance) - (together(groups.get(paths[i])!, groups.get(paths[j])!) ? distance / 4000 : distance / 20000);
        const x = dx / distance * force, y = dy / distance * force;
        moves.get(paths[i])!.x += x; moves.get(paths[i])!.y += y;
        moves.get(paths[j])!.x -= x; moves.get(paths[j])!.y -= y;
      }
    }
    for (const { a, b } of links) {
      const p = points.get(a)!, q = points.get(b)!;
      const distance = Math.hypot(p.x - q.x, p.y - q.y) || 1, pull = (distance - HEX.pitch) * 0.06;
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
