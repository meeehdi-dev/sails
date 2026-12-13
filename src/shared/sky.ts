// Shared constellations over the wire: pure, no DOM, erasable TypeScript only (the server imports it).
import { obj } from './discoveries.ts';
import { validateName } from './names.ts';

/** The highest constellation index either side accepts (a sanity cap). */
export const SKY_K_MAX = 1_000_000;
/** A star found by someone else is not an error: the client keeps it shining. */
export const SKY_TAKEN_ERROR = 'Already found';

export interface WireStar {
  k: number;
  i: number;
  by: string;
  /** Rounded to the day. */
  at: number;
  /** The twinkle slot (world seconds / 300) it was found in: one find per slot. */
  slot: number;
  you: boolean;
}
export interface WireDone {
  k: number;
  name: string;
  /** Completion day. */
  at: number;
  /** How many of its stars you found. */
  mine: number;
}
export interface SkyRes {
  /** The current constellation: the lowest incomplete one. */
  k: number;
  /** Found stars of the current constellation. */
  found: WireStar[];
  /** Finished constellations, oldest first (the newest SKY_DONE_MAX). */
  completed: WireDone[];
}
export const SKY_DONE_MAX = 200;

const int = (v: unknown, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;
const day = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 8.64e15;

/** Parses the reply defensively; null when the shape is wrong. Junk entries are skipped. */
export function parseSkyRes(v: unknown): SkyRes | null {
  const o = obj(v);
  if (!o || !int(o.k, SKY_K_MAX) || !Array.isArray(o.found) || !Array.isArray(o.completed)) return null;
  const found: WireStar[] = [];
  for (const e of o.found.slice(0, 64) as unknown[]) {
    const s = obj(e);
    const n = validateName(s?.by);
    if (
      s &&
      n.ok &&
      int(s.k, SKY_K_MAX) &&
      int(s.i, 63) &&
      day(s.at) &&
      int(s.slot, 1e12) &&
      typeof s.you === 'boolean'
    )
      found.push({ k: s.k, i: s.i, by: n.name, at: s.at, slot: s.slot, you: s.you });
  }
  const completed: WireDone[] = [];
  for (const e of o.completed.slice(-SKY_DONE_MAX) as unknown[]) {
    const d = obj(e);
    if (d && int(d.k, SKY_K_MAX) && typeof d.name === 'string' && d.name.length <= 80 && day(d.at) && int(d.mine, 64))
      completed.push({ k: d.k, name: d.name, at: d.at, mine: d.mine });
  }
  return { k: o.k, found, completed };
}
