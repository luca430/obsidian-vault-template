/** How the Research Log looks: what the user can change, its defaults and its limits. */
import { isRecord } from '../protocol';
import { sameRoom } from './hex';
import { LINES } from './relations';
import { KINDS, Kind } from './model';

// The colors of the theme, so that they fit it in light and dark, and what a custom one starts from.
export const PALETTE: Record<string, string> = {
  blue: '#086ddd', orange: '#ec7500', green: '#08b94e', purple: '#7852ee', red: '#e93147', cyan: '#00bfbc', yellow: '#e0ac00', pink: '#d53984', gray: '#8a8a8a',
};
export const STROKES = { solid: 'Solid', dashed: 'Dashed', dotted: 'Dotted', double: 'Double' };
export const HEADS = { arrow: 'Open arrow', hollow: 'Hollow triangle', filled: 'Filled triangle', cross: 'Cross in the middle', none: 'None' };
export interface LineLook { color: string; stroke: keyof typeof STROKES; head: keyof typeof HEADS }
/** Sizes in pixels at normal zoom, with the smallest and largest that still work. */
export const SIZES = {
  cardWidth: { name: 'Card width', min: 140, max: 360, step: 10, value: 200 },
  cardHeight: { name: 'Card height', min: 56, max: 180, step: 4, value: 76 },
  gap: { name: 'Space around cards', min: 40, max: 300, step: 10, value: 70 },
  thickness: { name: 'Line thickness', min: 0.5, max: 4, step: 0.25, value: 1.25 },
};
export type Size = keyof typeof SIZES;
export interface Look { lines: Record<string, LineLook>; icons: Record<Kind, string>; sizes: Record<Size, number> }

const lines: Record<string, LineLook> = {
  applies: { color: 'cyan', stroke: 'solid', head: 'arrow' },
  'special case of': { color: 'purple', stroke: 'solid', head: 'hollow' },
  supports: { color: 'yellow', stroke: 'solid', head: 'filled' },
  contradicts: { color: 'red', stroke: 'dashed', head: 'cross' },
  'same idea as': { color: 'pink', stroke: 'double', head: 'none' },
  '': { color: 'gray', stroke: 'dotted', head: 'none' },
};
const has = (table: object, key: string): boolean => Object.keys(table).includes(key);
const keys = <T extends object>(value: T) => Object.keys(value) as (keyof T)[];
export const defaultLook = (): Look => ({
  lines: Object.fromEntries(LINES.map(([relation]) => [relation, { ...lines[relation] }])),
  icons: Object.fromEntries(keys(KINDS).map(kind => [kind, KINDS[kind].icon])) as Record<Kind, string>,
  sizes: Object.fromEntries(keys(SIZES).map(size => [size, SIZES[size].value])) as Record<Size, number>,
});

export const isColor = (value: unknown): value is string => typeof value === 'string' && (has(PALETTE, value) || /^#[0-9a-f]{6}$/i.test(value));
export const css = (color: string): string => color === 'gray' ? 'var(--text-muted)' : color in PALETTE ? `var(--color-${color})` : color;

/** Accepts each stored choice that is valid; the others keep their default. */
export function readLook(value: unknown): Look {
  const look = defaultLook();
  if (!isRecord(value)) return look;
  const part = (key: string) => { const item = value[key]; return isRecord(item) ? item : {}; };
  for (const [relation, line] of Object.entries(look.lines)) {
    const saved = part('lines')[relation];
    if (!isRecord(saved)) continue;
    if (isColor(saved.color)) line.color = saved.color;
    if (typeof saved.stroke === 'string' && has(STROKES, saved.stroke)) line.stroke = saved.stroke as LineLook['stroke'];
    if (typeof saved.head === 'string' && has(HEADS, saved.head)) line.head = saved.head as LineLook['head'];
  }
  for (const kind of keys(look.icons)) { const icon = part('icons')[kind]; if (typeof icon === 'string' && /^[a-z0-9-]{1,80}$/.test(icon)) look.icons[kind] = icon; }
  for (const size of keys(SIZES)) {
    const saved = part('sizes')[size];
    if (typeof saved === 'number' && Number.isFinite(saved)) look.sizes[size] = Math.min(SIZES[size].max, Math.max(SIZES[size].min, saved));
  }
  // Saved when cards stood on a square grid: the same room for each card.
  const { gapX, gapY, gap } = part('sizes');
  if (gap === undefined && typeof gapX === 'number' && typeof gapY === 'number' && gapX > 0 && gapY > 0) {
    const { cardWidth, cardHeight } = look.sizes, room = sameRoom(cardWidth, cardHeight, { x: cardWidth + gapX, y: cardHeight + gapY });
    look.sizes.gap = Math.min(SIZES.gap.max, Math.max(SIZES.gap.min, Math.round(room / SIZES.gap.step) * SIZES.gap.step));
  }
  return look;
}
