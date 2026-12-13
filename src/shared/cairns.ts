// Shared cairn wire format and rules: pure, no DOM, erasable TypeScript only (the server imports it).
import { obj } from './discoveries.ts';
import { validateName } from './names.ts';

/** A client-generated stone id (store.ts newStoneId makes 28 base-36 chars). */
export const STONE_ID_RE = /^[A-Za-z0-9_-]{8,40}$/;
/** The 409 text for "not twice in a row" (the other 409, "Id taken", is a stone id clash). */
export const TWICE_ERROR = 'Not twice in a row';
/** `GET /v1/cairns/:id` names this many of the newest stones; older ones are only counted (the client draws them unnamed). */
export const CAIRN_DETAIL_MAX = 500;
/** The client never draws more than this many stones for one cairn (a sanity cap on a hostile `total`). */
export const CAIRN_TOTAL_MAX = 1_000_000;

/** A named stone as `GET /v1/cairns/:id` sends it (`at` is rounded to the day). */
export interface WireStone {
  id: string;
  by: string;
  at: number;
  you: boolean;
}
export interface CairnRes {
  /** Every stone ever placed, the founding stone excluded. */
  total: number;
  /** The newest min(total, CAIRN_DETAIL_MAX), oldest first. */
  stones: WireStone[];
}

/** Parses the reply defensively; null when the shape is wrong. Junk entries are skipped. */
export function parseCairnRes(v: unknown): CairnRes | null {
  const o = obj(v);
  if (!o || typeof o.total !== 'number' || !Number.isInteger(o.total) || o.total < 0 || o.total > CAIRN_TOTAL_MAX)
    return null;
  if (!Array.isArray(o.stones)) return null;
  const stones: WireStone[] = [];
  for (const e of o.stones.slice(0, CAIRN_DETAIL_MAX) as unknown[]) {
    const s = obj(e);
    const n = validateName(s?.by);
    if (!s || !n.ok || typeof s.id !== 'string' || !STONE_ID_RE.test(s.id) || typeof s.you !== 'boolean') continue;
    if (typeof s.at !== 'number' || !Number.isFinite(s.at) || s.at < 0 || s.at > 8.64e15) continue;
    stones.push({ id: s.id, by: n.name, at: s.at, you: s.you });
  }
  return { total: o.total, stones };
}
