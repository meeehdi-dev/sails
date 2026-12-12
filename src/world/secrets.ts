// PURE hidden spots (no three): hidden coves, shipwrecks and rock arches, plus the hint logic that points at them vaguely.
// Own RNG stream (SALT): gen.ts / decor.ts / lighthouse.ts draws never change. At most one spot per cell; it sits in open water
// (wrecks) or just off a plain island's shore (coves, arches), and never touches an island, a lighthouse or another spot.
import { cityById } from './atlas.ts';
import { islandById } from './charting.ts';
import { CELL, islandsInCell, islandsNear, type IslandData } from './gen.ts';
import { beaconOf, lighthousesNear } from './lighthouse.ts';
import { hash3, mulberry32 } from './rng.ts';
import { SHORE } from './shore.ts';
import { WORLD_SPAWN } from './state.ts';
import type { ThemeId } from './themes.ts';

export const SECRET_KINDS = ['cove', 'wreck', 'arch'] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

export interface Secret {
  /** `${cx},${cz}` of the cell that owns it. */
  id: string;
  kind: SecretKind;
  x: number;
  z: number;
  yaw: number;
}

export const SECRET_NAMES: Record<SecretKind, string> = { cove: 'Hidden cove', wreck: 'Old wreck', arch: 'Rock arch' };
/** Footprint radius (m) of each kind: nothing else is generated this close (plus a margin). */
export const SECRET_R: Record<SecretKind, number> = { cove: 12, wreck: 7, arch: 10 };
/** Solid parts as [local x, local z, radius] (local frame rotated by the spot's yaw): the render and the boat collide with the same circles. */
export const SECRET_SOLIDS: Record<SecretKind, readonly (readonly [number, number, number])[]> = {
  // beach disc, the rock behind it (wide, so three circles), and the side rock
  cove: [
    [0, 0, 8],
    [-4, -4.5, 5],
    [4, -4.5, 5],
    [0, -6, 5],
    [-5.4, -0.6, 3],
  ],
  wreck: [
    [-2.7, 0, 2],
    [0, 0, 2.3],
    [2.7, 0, 2],
  ],
  arch: [
    // pillars (base radius 3.3 m, stretched along z), then the two cap rocks beside them; the gap between pillars stays ~4 m
    [-5.5, 0, 3.3],
    [5.5, 0, 3.3],
    [-8.2, -1.6, 1.4],
    [8.2, 1.6, 1.4],
  ],
};
/** Getting this close (m) to the centre counts as finding it. */
export const VISIT_R = 45;

const SALT = 0x5ec7,
  CHANCE = 0.14,
  /** Spots stay this far inside their cell, so spots of neighbouring cells are never closer than 2 x this. */
  EDGE = 80,
  /** Gap (m) kept to an island's shore: tighter for the shore-side spots than for wrecks. */
  CLEAR_NEAR = 25,
  CLEAR_OPEN = 60,
  WOBBLE = 1.12,
  TRIES = 12,
  SPAWN_CLEAR = 150,
  MARGIN_CELLS = 1;

const KIND_ODDS: readonly (readonly [SecretKind, number])[] = [
  ['cove', 0.3],
  ['arch', 0.6],
  ['wreck', 1],
];

/** Clear of every island shore (+ `gap`), every lighthouse, and the spawn. */
function clearAt(x: number, z: number, r: number, gap: number, seed: number, force: ThemeId | null): boolean {
  if (Math.hypot(x - WORLD_SPAWN.x, z - WORLD_SPAWN.z) < SPAWN_CLEAR) return false;
  for (const i of islandsNear(x, z, 260, seed, []))
    if (Math.hypot(i.x - x, i.z - z) < i.r * SHORE * WOBBLE + r + gap) return false;
  for (const b of lighthousesNear(x, z, 260, seed, [], force)) if (Math.hypot(b.x - x, b.z - z) < r + 30) return false;
  return true;
}

function generate(cx: number, cz: number, seed: number, force: ThemeId | null): Secret | null {
  const rng = mulberry32(hash3(hash3(cx, cz, SALT), seed | 0, SALT));
  // fixed draw order, so a later rejection never shifts the other draws
  if (rng() >= CHANCE) return null;
  const k = rng(),
    pickA = rng(),
    plain = islandsInCell(cx, cz, seed).filter((i) => !i.city);
  let kind = KIND_ODDS.find(([, p]) => k < p)![0];
  const anchor: IslandData | undefined = plain[Math.min(plain.length - 1, Math.floor(pickA * plain.length))];
  if (kind !== 'wreck' && !anchor) kind = 'wreck';
  const r = SECRET_R[kind],
    ox = cx * CELL,
    oz = cz * CELL;
  for (let t = 0; t < TRIES; t++) {
    let x: number, z: number, yaw: number;
    if (kind === 'wreck' || !anchor) {
      x = ox + EDGE + rng() * (CELL - 2 * EDGE);
      z = oz + EDGE + rng() * (CELL - 2 * EDGE);
      yaw = rng() * Math.PI * 2;
    } else {
      const a = rng() * Math.PI * 2,
        d = anchor.r * SHORE * WOBBLE + r + CLEAR_NEAR + 5 + rng() * 50;
      x = anchor.x + Math.cos(a) * d;
      z = anchor.z + Math.sin(a) * d;
      yaw = kind === 'cove' ? Math.PI / 2 - a : rng() * Math.PI * 2; // a cove opens away from its island
    }
    if (x < ox + EDGE || x > ox + CELL - EDGE || z < oz + EDGE || z > oz + CELL - EDGE) continue;
    if (clearAt(x, z, r, kind === 'wreck' ? CLEAR_OPEN : CLEAR_NEAR, seed, force))
      return { id: `${cx},${cz}`, kind, x, z, yaw };
  }
  return null;
}

// per-cell memo: spots are needed on cell change and for visit checks at a few Hz
const memo = new Map<number, Secret | null>();
let memoSeed = NaN,
  memoForce: ThemeId | null = null;
const MEMO_MAX = 4096;

/** The spot owned by cell (cx, cz), or null. */
export function secretInCell(cx: number, cz: number, seed: number, force: ThemeId | null = null): Secret | null {
  if (seed !== memoSeed || force !== memoForce || memo.size > MEMO_MAX) {
    memo.clear();
    [memoSeed, memoForce] = [seed, force];
  }
  const key = (cx + 32768) * 65536 + (cz + 32768);
  if (!memo.has(key)) memo.set(key, generate(cx, cz, seed, force));
  return memo.get(key)!;
}

const ID_RE = /^(-?\d{1,9}),(-?\d{1,9})$/;
export const isSecretId = (id: string): boolean => ID_RE.test(id);

/** The spot with this id on this seed, or null for malformed / unknown ids. */
export function secretById(id: string, seed: number, force: ThemeId | null = null): Secret | null {
  const m = ID_RE.exec(id);
  return m ? secretInCell(Number(m[1]), Number(m[2]), seed, force) : null;
}

/** Fill `out` (cleared first) with spots whose centre is within `radius` of (x, z). */
export function secretsNear(
  x: number,
  z: number,
  radius: number,
  seed: number,
  out: Secret[],
  force: ThemeId | null = null,
): Secret[] {
  out.length = 0;
  const pad = MARGIN_CELLS * CELL,
    x0 = Math.floor((x - radius - pad) / CELL),
    x1 = Math.floor((x + radius + pad) / CELL),
    z0 = Math.floor((z - radius - pad) / CELL),
    z1 = Math.floor((z + radius + pad) / CELL);
  for (let cz = z0; cz <= z1; cz++)
    for (let cx = x0; cx <= x1; cx++) {
      const s = secretInCell(cx, cz, seed, force);
      if (s && Math.hypot(s.x - x, s.z - z) <= radius) out.push(s);
    }
  return out;
}

/** Debug: the closest spot of `kind` around (x, z), searched ring by ring (null if none within `maxRing` cells). */
export function nearestSecret(
  x: number,
  z: number,
  kind: SecretKind,
  seed: number,
  maxRing = 24,
  force: ThemeId | null = null,
): Secret | null {
  const cx = Math.floor(x / CELL),
    cz = Math.floor(z / CELL);
  let best: Secret | null = null,
    bestD = Infinity;
  for (let ring = 0; ring <= maxRing; ring++) {
    for (let dz = -ring; dz <= ring; dz++)
      for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        const s = secretInCell(cx + dx, cz + dz, seed, force);
        if (s?.kind !== kind) continue;
        const d = Math.hypot(s.x - x, s.z - z);
        if (d < bestD) {
          best = s;
          bestD = d;
        }
      }
    if (best && bestD <= ring * CELL) return best;
  }
  return best;
}

/** World-space collision circles of a spot (allocates: call on build, not per frame). */
export function secretSolids(s: Secret): { x: number; z: number; r: number }[] {
  const c = Math.cos(s.yaw),
    n = Math.sin(s.yaw);
  return SECRET_SOLIDS[s.kind].map(([lx, lz, r]) => ({ x: s.x + lx * c + lz * n, z: s.z - lx * n + lz * c, r }));
}

/** Stamp id for a found spot: kind first (names the stamp), then the seed (stamps are global). */
export const secretStampId = (s: Secret, seed: number): string => `${s.kind}:${(seed >>> 0).toString(16)}:${s.id}`;

// --- hints -----------------------------------------------------------------------------------------------------------

export const DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const;
/** Vague distances, nearest first (see distWord). */
export const DISTS = ["a stone's throw", 'a short sail', "a day's sail"] as const;
const DIST_CUTS = [700, 1800];
export const HINT_RANGE = 3000;

/** Compass word of the bearing from (ax, az) to (bx, bz); north is -z, east is +x. */
export function compass(ax: number, az: number, bx: number, bz: number): (typeof DIRS)[number] {
  const a = Math.atan2(bx - ax, az - bz); // clockwise from north
  return DIRS[(Math.round(a / (Math.PI / 4)) + 8) % 8]!;
}
export function distWord(d: number): (typeof DISTS)[number] {
  return DISTS[d < DIST_CUTS[0]! ? 0 : d < DIST_CUTS[1]! ? 1 : 2]!;
}

export type RefKind = 'city' | 'light';
export interface Hint {
  spotKind: SecretKind;
  refKind: RefKind;
  /** Bottle params: the spot id, the reference city id, the vague words, `name` (the city) and, for a light hint, `color` (its light). */
  params: Record<string, string> & { spot: string; ref: string; dir: string; dist: string; name: string };
}

/** Where the words are measured from: the city centre, or its lighthouse when `color` is given. Null if that light does not exist. */
function refPoint(
  c: IslandData,
  seed: number,
  color: string | undefined,
  force: ThemeId | null,
): { x: number; z: number } | null {
  if (color === undefined) return c;
  const b = beaconOf(c, seed, undefined, force);
  return b?.char.color === color ? b : null;
}

/** A hint at an unvisited spot within HINT_RANGE of (x, z), measured from the nearest city or its lighthouse; null if none works. */
export function makeHint(
  x: number,
  z: number,
  seed: number,
  rng: () => number,
  known: readonly string[] = [],
  force: ThemeId | null = null,
): Hint | null {
  const skip = new Set(known);
  const spots = secretsNear(x, z, HINT_RANGE, seed, [], force).filter((s) => !skip.has(s.id));
  while (spots.length > 0) {
    const s = spots.splice(Math.min(spots.length - 1, Math.floor(rng() * spots.length)), 1)[0]!;
    const c = islandsNear(s.x, s.z, HINT_RANGE, seed, [])
      .filter((i) => i.city && cityById(i.id, seed, force))
      .sort((a, b) => Math.hypot(a.x - s.x, a.z - s.z) - Math.hypot(b.x - s.x, b.z - s.z))[0];
    if (!c) continue;
    const beacon = rng() < 0.5 ? beaconOf(c, seed, undefined, force) : null,
      from: { x: number; z: number } = beacon ?? c;
    return {
      spotKind: s.kind,
      refKind: beacon ? 'light' : 'city',
      params: {
        spot: s.id,
        ref: c.id,
        dir: compass(from.x, from.z, s.x, s.z),
        dist: distWord(Math.hypot(s.x - from.x, s.z - from.z)),
        name: cityById(c.id, seed, force)!.name,
        ...(beacon ? { color: beacon.char.color } : {}),
      },
    };
  }
  return null;
}

/** The spot a hint leads to, or null unless the spot, the city (and light) exist and the words match the geometry from there. */
export function resolveHint(
  params: Readonly<Record<string, string>>,
  seed: number,
  force: ThemeId | null = null,
): Secret | null {
  const s = secretById(params.spot ?? '', seed, force),
    c = cityById(params.ref ?? '', seed, force),
    island = c ? islandById(c.id, seed) : null;
  if (!s || !c || !island || params.name !== c.name) return null;
  const from = refPoint(island, seed, params.color, force);
  if (!from) return null;
  const ok =
    params.dir === compass(from.x, from.z, s.x, s.z) &&
    params.dist === distWord(Math.hypot(s.x - from.x, s.z - from.z));
  return ok ? s : null;
}
