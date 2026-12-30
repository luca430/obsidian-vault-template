/** The honeycomb the cards stand on: every card has the middle of a hexagon of its own. */

export interface Point { x: number; y: number }
/** A hexagon by its column and row; odd columns stand half a hexagon lower. */
export interface Hex { column: number; row: number }

// The size of a card, and the distance between the middles of two neighbouring hexagons, which
// is also their height. Both follow the settings, through `setSizes`.
export const CARD = { width: 200, height: 76 };
export const HEX = { pitch: 281 };
/** The height of the smallest hexagon that holds a card. */
const snug = (width: number, height: number): number => (Math.sqrt(3) * width + height) / 2;
/** The space around a card for which hexagons take as much room as the cells of a square grid. */
export const sameRoom = (width: number, height: number, cell: Point): number => Math.sqrt(cell.x * cell.y * 2 / Math.sqrt(3)) - snug(width, height);
export function setSizes(sizes: { cardWidth: number; cardHeight: number; gap: number }): void {
  CARD.width = sizes.cardWidth; CARD.height = sizes.cardHeight;
  HEX.pitch = Math.round(snug(sizes.cardWidth, sizes.cardHeight) + sizes.gap);
}

const HALF = Math.sqrt(3) / 2;
export const center = (place: Point): Point => ({ x: place.x + CARD.width / 2, y: place.y + CARD.height / 2 });
/** The middle of a hexagon, in hexagons. */
export const unit = ({ column, row }: Hex): Point => ({ x: column * HALF, y: row + (column & 1) / 2 });
/** Where a card stands in a hexagon; like every place, its upper left corner. */
export const placeIn = (hex: Hex): Point => { const { x, y } = unit(hex); return { x: x * HEX.pitch, y: y * HEX.pitch }; };
export const keyOf = ({ column, row }: Hex): string => `${column} ${row}`;

/** The hexagon a place is in; adding 0 turns a -0 into 0. */
export function hexAt(place: Point): Hex {
  const x = place.x / HEX.pitch, y = place.y / HEX.pitch, near = Math.round(x / HALF) + 0;
  let best: Hex = { column: near, row: 0 }, distance = Infinity;
  for (const column of [near, near - 1, near + 1]) {
    const hex = { column, row: Math.round(y - (column & 1) / 2) + 0 }, middle = unit(hex), away = Math.hypot(middle.x - x, middle.y - y);
    if (away < distance - 1e-9) { best = hex; distance = away; }
  }
  return best;
}

/** The six hexagons around one, clockwise from the one above. */
export function around({ column, row }: Hex): Hex[] {
  const low = column & 1;
  return [
    { column, row: row - 1 }, { column: column + 1, row: row - 1 + low }, { column: column + 1, row: row + low },
    { column, row: row + 1 }, { column: column - 1, row: row + low }, { column: column - 1, row: row - 1 + low },
  ];
}

/** The middle of the free hexagon nearest to where a card would like to be. */
export function freeNear(places: Iterable<Point>, wanted: Point): Point {
  const taken = new Set([...places].map(place => keyOf(hexAt(place)))), start = hexAt(wanted);
  let best: Point | undefined, distance = Infinity;
  // Hexagons of a wider ring are at least this far away.
  for (let ring = 0; !best || (ring - 1) * HALF * HEX.pitch < distance; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const hex = { column: start.column + dx, row: start.row + dy }, point = placeIn(hex);
        const away = Math.hypot(point.x - wanted.x, point.y - wanted.y);
        if (away < distance - 1e-6 && !taken.has(keyOf(hex))) { best = point; distance = away; }
      }
    }
  }
  return best;
}

const text = (value: number): string => String(Math.round(value * 10) / 10);
/** The outline of hexagons taken together, `inset` within their border and with round corners. */
export function outline(hexes: Hex[], inset: number, round = 16): string {
  const own = new Set(hexes.map(keyOf)), radius = HEX.pitch / Math.sqrt(3);
  const name = (point: Point) => `${Math.round(point.x)} ${Math.round(point.y)}`;
  // The sides without a neighbour, clockwise, by where they start.
  const sides = new Map<string, { from: Point; to: Point }>();
  for (const hex of hexes) {
    const middle = center(placeIn(hex));
    const corner = (index: number): Point => ({ x: middle.x + radius * Math.cos((index - 2) * Math.PI / 3), y: middle.y + radius * Math.sin((index - 2) * Math.PI / 3) });
    around(hex).forEach((other, index) => { if (!own.has(keyOf(other))) { const from = corner(index); sides.set(name(from), { from, to: corner(index + 1) }); } });
  }
  const paths: string[] = [];
  while (sides.size) {
    const loop: Point[] = [];
    for (let key: string | undefined = sides.keys().next().value; key !== undefined && sides.has(key);) {
      const side: { from: Point; to: Point } = sides.get(key)!;
      sides.delete(key); loop.push(side.from); key = name(side.to);
    }
    // Each corner moves inwards along both of its sides.
    const inner = loop.map((point, index) => {
      const before = loop.at(index - 1)!, after = loop[(index + 1) % loop.length];
      const normal = (a: Point, b: Point) => { const length = Math.hypot(b.x - a.x, b.y - a.y); return { x: -(b.y - a.y) / length, y: (b.x - a.x) / length }; };
      const a = normal(before, point), b = normal(point, after), scale = inset / (1 + a.x * b.x + a.y * b.y);
      return { x: point.x + (a.x + b.x) * scale, y: point.y + (a.y + b.y) * scale };
    });
    const towards = (a: Point, b: Point) => { const part = Math.min(0.5, round / Math.hypot(b.x - a.x, b.y - a.y)); return `${text(a.x + (b.x - a.x) * part)} ${text(a.y + (b.y - a.y) * part)}`; };
    paths.push(inner.map((point, index) => {
      const before = inner.at(index - 1)!, after = inner[(index + 1) % inner.length];
      return `${index ? 'L' : 'M'} ${towards(point, before)} Q ${text(point.x)} ${text(point.y)} ${towards(point, after)}`;
    }).join(' ') + ' Z');
  }
  return paths.join(' ');
}
