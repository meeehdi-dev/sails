// PURE dock requests (no three, no DOM): a harbour asks you to carry something to another city.
// offered -> accepted -> delivered, no timers. Offers are deterministic in (seed, dock city, completed count, arrival count).
import { cityById } from '../world/atlas.ts';
import { islandsInCell } from '../world/gen.ts';
import { hash3, mulberry32, seedFromString } from '../world/rng.ts';
import type { ThemeId } from '../world/themes.ts';

export const CARGO_KINDS = ['parcel', 'plant', 'cutting', 'cat', 'fisherman'] as const;
export type Cargo = (typeof CARGO_KINDS)[number];
export type Phase = 'offered' | 'accepted' | 'delivered';

export const MAX_ACTIVE = 3,
  OFFER_CHANCE = 0.5,
  /** Destination city: this many cells away (Chebyshev), both ends included. */
  MIN_CELLS = 1,
  MAX_CELLS = 4,
  R_MIN = 260,
  R_MAX = 420,
  /** The search circle holds the whole destination island: centre offset + this pad <= radius. */
  CITY_PAD = 80;

const SALT = 0x7e9e,
  ID_RE = /^(-?\d{1,9}),(-?\d{1,9}),\d{1,3}$/,
  MAX_ID = 64,
  REQ_ID_RE = /^-?\d{1,9},-?\d{1,9},\d{1,3}>-?\d{1,9},-?\d{1,9},\d{1,3}#\d{1,9}$/;

export interface Request {
  /** `${from}>${to}#${arrival}`: unique per offer, and short enough for a stamp id. */
  id: string;
  seed: number;
  cargo: Cargo;
  phase: Phase;
  /** City ids. */
  from: string;
  to: string;
  /** Fuzzy search circle (world metres): offset from the destination but always containing it. */
  cx: number;
  cz: number;
  r: number;
}

export interface OfferInput {
  seed: number;
  /** The dock's city id. */
  from: string;
  completed: number;
  /** Dock arrivals so far (every arrival counts, offered or not), so a revisit rolls again. */
  arrivals: number;
  active: number;
  /** Destinations to skip (already being carried to). */
  avoid?: readonly string[];
  force?: ThemeId | null;
}

/** City ids in the cell ring [min, max] around the cell of `from`, in a stable order. */
export function citiesAround(seed: number, from: string, min = MIN_CELLS, max = MAX_CELLS): string[] {
  const m = ID_RE.exec(from);
  if (!m) return [];
  const cx0 = Number(m[1]),
    cz0 = Number(m[2]),
    out: string[] = [];
  for (let cz = cz0 - max; cz <= cz0 + max; cz++)
    for (let cx = cx0 - max; cx <= cx0 + max; cx++) {
      const ring = Math.max(Math.abs(cx - cx0), Math.abs(cz - cz0));
      if (ring < min || ring > max) continue;
      for (const i of islandsInCell(cx, cz, seed)) if (i.city) out.push(i.id);
    }
  return out;
}

/** A request for a known destination (debug and offerFor share it). `rng` draws the circle. */
export function makeRequest(
  seed: number,
  from: string,
  to: string,
  cargo: Cargo,
  arrival: number,
  rng: () => number,
): Request | null {
  const c = cityById(to, seed, null);
  if (!c) return null;
  const r = R_MIN + rng() * (R_MAX - R_MIN),
    d = rng() * (r - CITY_PAD),
    a = rng() * Math.PI * 2;
  return {
    id: `${from}>${to}#${arrival}`,
    seed,
    cargo,
    phase: 'offered',
    from,
    to,
    cx: c.x + Math.cos(a) * d,
    cz: c.z + Math.sin(a) * d,
    r,
  };
}

/** The offer (or null) for this dock arrival. About half of the arrivals get one; none while 3 requests are active. */
export function offerFor(i: OfferInput): Request | null {
  if (i.active >= MAX_ACTIVE) return null;
  const rng = mulberry32(hash3(hash3(seedFromString(i.from), i.completed, i.arrivals), i.seed | 0, SALT));
  if (rng() >= OFFER_CHANCE) return null;
  const avoid = i.avoid ?? [],
    list = citiesAround(i.seed, i.from).filter((id) => !avoid.includes(id));
  if (list.length === 0) return null;
  const to = list[Math.floor(rng() * list.length)]!,
    cargo = CARGO_KINDS[Math.floor(rng() * CARGO_KINDS.length)]!;
  return makeRequest(i.seed, i.from, to, cargo, i.arrivals, rng);
}

/** offered -> accepted; anything else is not a valid move (null). */
export const accept = (r: Request): Request | null => (r.phase === 'offered' ? { ...r, phase: 'accepted' } : null);

/** accepted -> delivered, only at the destination dock. */
export const deliver = (r: Request, atCity: string): Request | null =>
  r.phase === 'accepted' && r.to === atCity ? { ...r, phase: 'delivered' } : null;

const finite = (v: unknown, lim: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < lim;

/** Saved requests: only accepted ones survive, at most MAX_ACTIVE, each with a destination that resolves and a circle that holds it. */
export function sanitizeActive(raw: unknown): Request[] {
  if (!Array.isArray(raw)) return [];
  const out: Request[] = [],
    seen = new Set<string>();
  for (const o of raw as unknown[]) {
    if (out.length >= MAX_ACTIVE) break;
    if (typeof o !== 'object' || o === null) continue;
    const q = o as Record<string, unknown>;
    const { id, seed, cargo, phase, from, to, cx, cz, r } = q;
    if (typeof id !== 'string' || id.length > MAX_ID || !REQ_ID_RE.test(id) || seen.has(id)) continue;
    if (
      !Number.isInteger(seed) ||
      !finite(seed, 2 ** 32) ||
      phase !== 'accepted' ||
      !CARGO_KINDS.includes(cargo as Cargo)
    )
      continue;
    if (typeof from !== 'string' || typeof to !== 'string' || !ID_RE.test(from) || !ID_RE.test(to)) continue;
    if (!finite(cx, 1e9) || !finite(cz, 1e9) || !finite(r, 5000) || r < 50) continue;
    const c = cityById(to, seed, null);
    if (!c || Math.hypot(cx - c.x, cz - c.z) > r) continue;
    seen.add(id);
    out.push({ id, seed, cargo: cargo as Cargo, phase, from, to, cx, cz, r });
  }
  return out;
}
