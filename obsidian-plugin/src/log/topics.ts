/** The map of the topics: each has a region of hexagons, and a card with several topics stands
 * where their regions overlap. New cards join their region, and the others stay. */
import { HEX, Hex, Point, around, hexAt, keyOf, placeIn, unit } from './hex';

/** Where a card stands, and the topics it was placed for. */
export interface Place extends Point { pinned?: boolean; groups?: string[] }
export type Places = Record<string, Place>;
export interface Tie { a: string; b: string }
/** A card with its topics, the main one first. */
export interface Card { path: string; groups: string[] }

interface Piece { path: string; groups: string[]; ties: Piece[]; hex: Hex; at: Point; fixed: boolean; mark?: number }
// Cards without a topic form a region of their own, apart from the others.
const regions = (card: Card): string[] => card.groups.length ? card.groups : [''];
/** How different the topics of two neighbours are: 0 for the same ones, 1 when they share none. */
const unlike = (a: string[], b: string[]): number => { const common = a.filter(group => b.includes(group)).length; return 1 - common / (a.length + b.length - common); };
// The same project always gives the same picture: chance starts from a fixed number.
const chance = (seed: number) => () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// What makes a map good. Being in one piece counts most, then regions that keep to themselves.
const WEIGHT = { pieces: 12, stranger: 2.5, unlike: 1, spread: 1, tie: 0.06 };

// Numbers instead of texts, because the search looks at hexagons millions of times.
const spot = (column: number, row: number): number => (column + 32768) * 65536 + row + 32768;
/** The hexagons with their cards, and how good a part of the map is. */
class Board {
  pieces: Piece[] = [];
  private taken = new Map<number, Piece>();
  private members = new Map<string, Piece[]>();
  private sums = new Map<string, { x: number; y: number; square: number; count: number }>();
  private mark = 0;

  at({ column, row }: Hex): Piece | undefined { return this.taken.get(spot(column, row)); }
  mates(group: string): Piece[] { return this.members.get(group) ?? []; }
  add(piece: Piece): void {
    this.pieces.push(piece); this.put(piece, piece.hex);
    if (!piece.fixed) for (const group of piece.groups) this.members.set(group, [...this.mates(group), piece]);
  }
  remove(piece: Piece): void {
    this.lift(piece); this.pieces.splice(this.pieces.indexOf(piece), 1);
    for (const group of piece.groups) this.members.set(group, this.mates(group).filter(other => other !== piece));
  }

  /** A card the user moved keeps its hexagon, and does not pull its topics there. */
  private count({ groups, at, fixed }: Piece, sign: number): void {
    if (!fixed) for (const group of groups) {
      let sum = this.sums.get(group);
      if (!sum) this.sums.set(group, sum = { x: 0, y: 0, square: 0, count: 0 });
      sum.x += sign * at.x; sum.y += sign * at.y; sum.square += sign * (at.x * at.x + at.y * at.y); sum.count += sign;
    }
  }
  private lift(piece: Piece): void { this.taken.delete(spot(piece.hex.column, piece.hex.row)); this.count(piece, -1); }
  private put(piece: Piece, hex: Hex): void { piece.hex = hex; piece.at = unit(hex); this.taken.set(spot(hex.column, hex.row), piece); this.count(piece, 1); }
  /** Puts a card in another hexagon; one that stands there takes its place. */
  move(piece: Piece, hex: Hex): void {
    const other = this.at(hex), from = piece.hex;
    this.lift(piece); if (other) { this.lift(other); this.put(other, from); }
    this.put(piece, hex);
  }

  /** What it costs that the regions of these topics are in pieces. */
  broken(groups: Iterable<string>): number {
    let extra = 0;
    for (const group of groups) {
      const mates = this.mates(group), mark = ++this.mark; let parts = 0;
      for (const mate of mates) mate.mark = mark;
      for (const first of mates) {
        if (first.mark !== mark) continue;
        parts++; first.mark = 0;
        for (const queue = [first]; queue.length;) {
          for (const hex of around(queue.pop()!.hex)) { const next = this.at(hex); if (next?.mark === mark) { next.mark = 0; queue.push(next); } }
        }
      }
      extra += Math.max(0, parts - 1);
    }
    return WEIGHT.pieces * extra;
  }

  /** The rest of the cost, as far as it depends on where these cards are; lower is better. */
  cost(pieces: Piece[], groups: Iterable<string>): number {
    let cost = 0;
    for (const group of groups) {
      const sum = this.sums.get(group);
      if (sum?.count) cost += WEIGHT.spread * (sum.square - (sum.x * sum.x + sum.y * sum.y) / sum.count) / Math.sqrt(sum.count);
    }
    for (const piece of pieces) {
      for (const hex of around(piece.hex)) {
        const other = this.at(hex);
        if (other) { const far = unlike(piece.groups, other.groups); cost += far === 1 ? WEIGHT.stranger : WEIGHT.unlike * far; }
      }
      for (const other of piece.ties) cost += WEIGHT.tie * Math.sqrt((piece.at.x - other.at.x) ** 2 + (piece.at.y - other.at.y) ** 2);
    }
    return cost;
  }
  total(): number { const groups = [...this.members.keys()]; return this.cost(this.pieces, groups) + this.broken(groups); }
}

/** Where the middle of each region starts: overlapping ones close together, the others apart. */
function anchors(cards: Card[], random: () => number): Map<string, Point> {
  const size = new Map<string, number>(), shared = new Map<string, number>(), pair = (a: string, b: string) => `${a}\n${b}`;
  for (const card of cards) {
    const own = regions(card);
    for (const a of own) { size.set(a, (size.get(a) ?? 0) + 1); for (const b of own) shared.set(pair(a, b), (shared.get(pair(a, b)) ?? 0) + 1); }
  }
  const names = [...size.keys()].sort(), points = new Map(names.map(name => [name, { x: random() * 4, y: random() * 4 }]));
  const wanted = (a: string, b: string) => {
    const [p, q] = [size.get(a)!, size.get(b)!], common = shared.get(pair(a, b)) ?? 0, apart = 0.525 * (Math.sqrt(p) + Math.sqrt(q));
    return common ? apart * (1 - common / (p + q - common)) : apart + 1.5;
  };
  for (let step = 0; step < 300; step++) {
    for (const a of names) for (const b of names) {
      if (a >= b) continue;
      const p = points.get(a)!, q = points.get(b)!, dx = q.x - p.x || 0.01, dy = q.y - p.y, distance = Math.hypot(dx, dy);
      const change = (distance - wanted(a, b)) / distance * (shared.has(pair(a, b)) ? 0.2 : 0.08);
      p.x += dx * change; p.y += dy * change; q.x -= dx * change; q.y -= dy * change;
    }
  }
  return points;
}

/** A new map of all cards; those the user moved stay where they are. */
export function arrangeTopics(existing: Places, cards: Card[], ties: Tie[]): Places {
  const sorted = [...cards].sort((a, b) => a.path.localeCompare(b.path));
  // A few beginnings for a small map, where each is quick; the best result counts.
  const tries = sorted.length > 150 ? 1 : 4;
  let best: Board | undefined, lowest = Infinity;
  for (let seed = 1; seed <= tries; seed++) {
    const board = attempt(existing, sorted, ties, chance(seed)), cost = board.total();
    if (cost < lowest - 1e-9) { best = board; lowest = cost; }
  }
  return Object.fromEntries((best?.pieces ?? []).map(({ path, hex, groups, fixed }) => [path, place(hex, groups, fixed)]));
}
const place = (hex: Hex, groups: string[], pinned: boolean): Place => ({ ...placeIn(hex), groups: groups.filter(Boolean), ...(pinned ? { pinned } : {}) });

function attempt(existing: Places, cards: Card[], ties: Tie[], random: () => number): Board {
  const board = new Board(), middles = anchors(cards, random), pieces = new Map<string, Piece>();
  const free = (wanted: Point) => hexAt({ x: wanted.x * HEX.pitch, y: wanted.y * HEX.pitch });
  const settle = (card: Card, hex: Hex, fixed: boolean) => {
    const free = nearest(board, hex), piece = { path: card.path, groups: regions(card), ties: [], hex: free, at: unit(free), fixed };
    pieces.set(card.path, piece); board.add(piece);
  };
  for (const card of cards) if (existing[card.path]?.pinned) settle(card, hexAt(existing[card.path]), true);
  // Cards of many topics first: they belong in the middle, and the others stand around them.
  for (const card of cards.filter(card => !pieces.has(card.path)).sort((a, b) => b.groups.length - a.groups.length)) {
    const own = regions(card).map(group => middles.get(group)!);
    settle(card, free({ x: own.reduce((sum, p) => sum + p.x, 0) / own.length, y: own.reduce((sum, p) => sum + p.y, 0) / own.length }), false);
  }
  for (const { a, b } of ties) { const [p, q] = [pieces.get(a), pieces.get(b)]; if (p && q) { p.ties.push(q); q.ties.push(p); } }
  // Cards move or change places; at first also for the worse, so that whole regions can turn.
  const loose = board.pieces.filter(piece => !piece.fixed), pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)];
  const broken = new Map([...middles.keys()].map(group => [group, board.broken([group])]));
  const steps = loose.length > 1 ? Math.min(20000, 400 * loose.length) : 0;
  for (let step = 0; step < steps; step++) {
    const heat = 2.5 * (1 - step / steps) ** 2 + 0.01, piece = pick(loose);
    const beside = random() < 0.6 ? pick(board.mates(pick(piece.groups))) : piece, hex = random() < 0.2 ? pick(loose).hex : pick(around(beside.hex));
    const other = board.at(hex);
    if (other === piece || other?.fixed) continue;
    const both = other ? [piece, other] : [piece], groups = other ? new Set([...piece.groups, ...other.groups]) : piece.groups;
    // How much worse the map may become this time.
    const from = piece.hex, before = board.cost(both, groups), limit = -heat * Math.log(random() || 1e-12);
    board.move(piece, hex);
    const worse = board.cost(both, groups) - before;
    // Whole regions are the rule: looking for pieces, the slow part, is only needed when the rest is good enough.
    let old = 0;
    for (const group of groups) old += broken.get(group) ?? 0;
    if (worse - old > limit) { board.move(piece, from); continue; }
    const now = new Map([...groups].map(group => [group, board.broken([group])]));
    if (worse - old + [...now.values()].reduce((sum, cost) => sum + cost, 0) > limit) board.move(piece, from);
    else for (const [group, cost] of now) broken.set(group, cost);
  }
  return board;
}

/** The free hexagon nearest to one. */
function nearest(board: Board, start: Hex): Hex {
  const seen = new Set([keyOf(start)]);
  for (let ring = [start]; ;) {
    const free = ring.find(hex => !board.at(hex));
    if (free) return free;
    ring = ring.flatMap(around).filter(hex => !seen.has(keyOf(hex)) && seen.add(keyOf(hex)));
  }
}

const same = (a: string[] = [], b: string[]): boolean => a.length === b.length && a.every(group => b.includes(group));
/** Adds new cards to the map, also those whose topics changed; no other card moves. */
export function placeByTopic(existing: Places, cards: Card[], ties: Tie[]): Places {
  const places: Places = {}, waiting: Card[] = [];
  for (const card of cards) {
    const old = existing[card.path];
    if (old && same(old.groups, card.groups)) places[card.path] = old;
    else if (old?.pinned) places[card.path] = { ...old, groups: card.groups };
    else waiting.push(card);
  }
  if (!waiting.length) return places;
  if (!Object.values(places).some(place => !place.pinned) && waiting.length > Object.keys(places).length) return arrangeTopics(places, cards, ties);
  const board = new Board(), pieces = new Map<string, Piece>();
  const add = (card: Card, hex: Hex, fixed: boolean): Piece => {
    const piece: Piece = { path: card.path, groups: regions(card), ties: [], hex, at: unit(hex), fixed };
    for (const { a, b } of ties) { const other = a === card.path ? pieces.get(b) : b === card.path ? pieces.get(a) : undefined; if (other) { piece.ties.push(other); other.ties.push(piece); } }
    pieces.set(card.path, piece); board.add(piece);
    return piece;
  };
  for (const card of cards) if (places[card.path]) add(card, hexAt(places[card.path]), !!places[card.path].pinned);
  for (const card of waiting.sort((a, b) => a.path.localeCompare(b.path))) {
    const own = regions(card), mates = board.pieces.filter(piece => piece.groups.some(group => own.includes(group))), loose = mates.filter(piece => !piece.fixed);
    const spots = new Map<string, Hex>();
    for (const mate of loose.length ? loose : mates) for (const hex of around(mate.hex)) if (!board.at(hex)) spots.set(keyOf(hex), hex);
    // A region of its own starts to the right of everything.
    if (!spots.size) {
      const hexes = board.pieces.map(piece => piece.hex), hex = nearest(board, hexes.length ? { column: Math.max(...hexes.map(hex => hex.column)) + 2, row: Math.min(...hexes.map(hex => hex.row)) } : { column: 0, row: 0 });
      spots.set(keyOf(hex), hex);
    }
    let best: Hex | undefined, lowest = Infinity;
    for (const hex of spots.values()) {
      const piece = add(card, hex, false), cost = board.cost([piece], own) + board.broken(own);
      board.remove(piece); for (const other of piece.ties) other.ties.pop();
      if (cost < lowest - 1e-9) { best = hex; lowest = cost; }
    }
    add(card, best!, false); places[card.path] = place(best!, own, false);
  }
  return places;
}
