// PURE stampbook layout: which stamp sits in which slot of which page, plus each stamp's seeded wobble.
import { hash3, mulberry32, seedFromString } from '../world/rng.ts';

export const SLOTS_PER_PAGE = 6;
export const MAX_ROT_DEG = 10;

export interface Laid<T> {
  item: T;
  /** Offset from the slot centre as a fraction of the slot size. */
  dx: number;
  dy: number;
  /** Degrees, within ±MAX_ROT_DEG. */
  rot: number;
  /** 0..1: how patchy the ink is (0 = even press). */
  ink: number;
  /** Seed for the SVG ink noise. */
  noise: number;
}
export type Page<T> = (Laid<T> | null)[];

/** Offset magnitude per axis, as a fraction of the slot: a clearly scattered look that still reads in order. */
export const OFFSET_MIN = 0.1,
  OFFSET_MAX = 0.18;
/** A stamp may drift this far (slot fractions) toward the page edge: its slack plus the page margin. */
export const EDGE_ROOM = 0.18;

/** Same key, same wobble, on every device. `slot` (0..5, two columns by three rows) only limits drift toward the page edge. */
export function wobble(key: string, slot = 2): Omit<Laid<never>, 'item'> {
  const rng = mulberry32(hash3(seedFromString(key), 0x57a, 1));
  const off = (): number => (OFFSET_MIN + rng() * (OFFSET_MAX - OFFSET_MIN)) * (rng() < 0.5 ? -1 : 1);
  let dx = off(),
    dy = off();
  const col = slot % 2,
    row = Math.floor(slot / 2) % 3;
  // outward of the page edge: columns 0/1 have their outer side left/right, rows 0/2 top/bottom
  dx = col === 0 ? Math.max(dx, -EDGE_ROOM) : Math.min(dx, EDGE_ROOM);
  if (row === 0) dy = Math.max(dy, -EDGE_ROOM);
  if (row === 2) dy = Math.min(dy, EDGE_ROOM);
  const rot = (rng() * 2 - 1) * MAX_ROT_DEG,
    ink = rng();
  return { dx, dy, rot, ink, noise: 1 + Math.floor(rng() * 999) };
}

/** Undated stamps first (stored order), then by `at`; ties keep stored order. */
export function orderStamps<T extends { at: number | null }>(items: readonly T[]): T[] {
  const undated = items.filter((s) => s.at === null);
  const dated = items.filter((s) => s.at !== null).sort((a, b) => a.at! - b.at!);
  return [...undated, ...dated];
}

/** Pages that exist for `n` stamps: the ones holding stamps plus one empty page ahead. */
export const pageCount = (n: number): number => Math.ceil(n / SLOTS_PER_PAGE) + 1;

export function layoutPages<T extends { key: string; at: number | null }>(items: readonly T[]): Page<T>[] {
  const ordered = orderStamps(items);
  return Array.from({ length: pageCount(ordered.length) }, (_, p) =>
    Array.from({ length: SLOTS_PER_PAGE }, (_, s) => {
      const item = ordered[p * SLOTS_PER_PAGE + s];
      return item ? { item, ...wobble(item.key, s) } : null;
    }),
  );
}
