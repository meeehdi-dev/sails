// PURE procedural island generation (no three). The world is a function of (cell, seed) only.
import { HULL_R } from '../boat/physics.ts';
import { dockBearing } from './decor.ts';
import { cellRng, hash3, mulberry32 } from './rng.ts';
import { GROUND, SHORE } from './shore.ts';
import { WORLD_SPAWN, type Point } from './state.ts';

export const CELL = 512;
/** Streaming radius around the centre of the boat's cell: with clear-weather fog (k 0.0024) a shelf at this distance from any point of the cell is >= 96% fogged. */
export const STREAM_R = CELL * 2.2;
/** Main-island centres of plain cells stay this far from the cell edges. Spacing invariant (all islands): every lobe's wobbled sand ring (WOBBLE x SAND x r) lies >= RING_GAP inside its own cell, so rings of different cells are >= 2 x RING_GAP apart. Plain mains (r <= 22: ring 56.7 m) satisfy it with this margin. */
export const EDGE_MARGIN = 60;
/** City centres keep this far from the cell edges; a city's r is then capped so its ring still ends RING_GAP inside the cell (r <= (edge distance - RING_GAP) / (WOBBLE x SAND)). Positions never move with the size class. */
export const CITY_MARGIN = 90;
export const RING_GAP = 3;
export const SPAWN_CLEAR = 120;
/** Waterline radius as a multiple of the gen radius `r` (nominal; the shoreline wobbles up to +-11%). Spacing and the spawn clearance use it. */
export const SAND = SHORE;
/** The shoreline wobbles by up to +-11% (shore.ts): lobes keep that much extra gap. */
const WOBBLE = 1.12;
const ISLAND_CHANCE = 0.4;
/** Main islands with a base r >= CITY_MIN_R become cities with this chance (own RNG stream), and grow by a per-city scale in [CITY_SCALE_MIN, CITY_SCALE_MAX], then a size class (hamlet x0.8, great x1.2-1.35), clamped to CITY_R_MAX and to the cell. */
const CITY_MIN_R = 14,
  CITY_CHANCE = 0.48,
  CITY_SCALE_MIN = 1.25,
  CITY_SCALE_MAX = 1.5,
  CITY_SALT = 0xc17e,
  FORM_SALT = 0xf03a;
export const CITY_R_MAX = 44;
/** city.ts only fits >= 6 buildings from r ~17 up (the old minimum), so hamlets are floored here. */
const CITY_R_MIN = 17;
/** Minimum navigable gap (m, between grounding circles) in an atoll. */
const GAP_MIN = 2 * HULL_R + 8;
/** A sister islet may not lie within this angle of a city's dock bearing. */
export const DOCK_CLEAR = Math.PI / 4;

export const FORMS = ['single', 'cluster', 'twin', 'cove', 'chain', 'atoll', 'crescent', 'ring'] as const;
export type Form = (typeof FORMS)[number];

export interface IslandData {
  /** `${cx},${cz},${k}`: k is the index in the cell's list before the spawn filter (0 = main island). */
  id: string;
  /** A city island. The theme is picked in themes.ts. */
  city: boolean;
  form: Form;
  x: number;
  z: number;
  r: number;
  h: number;
  /** Second, smaller peak. */
  peak2: boolean;
  /** Boulder at the shore, at angle rockAng. */
  rock: boolean;
  rockAng: number;
}

const LO = EDGE_MARGIN,
  HI = CELL - EDGE_MARGIN;

interface Lobe {
  x: number;
  z: number;
  r: number;
}
type Rnd = () => number;
const TAU = Math.PI * 2;
const ri = (rnd: Rnd, a: number, b: number): number => a + Math.floor(rnd() * (b - a + 1));
/** Centre distance that leaves a channel of `g` m between the grounding circles (worst-case wobble). */
const chan = (ra: number, rb: number, g: number): number => WOBBLE * GROUND * (ra + rb) + g;
/** Centre distance of overlapping waterlines (f < 1; plateaus stay apart for f >= 0.5). */
const touch = (ra: number, rb: number, f: number): number => SAND * (ra + rb) * f;
const inside = (l: Lobe): boolean => {
  const e = WOBBLE * SAND * l.r + RING_GAP;
  return l.x >= e && l.x <= CELL - e && l.z >= e && l.z <= CELL - e;
};
const plateausApart = (ls: Lobe[]): boolean =>
  ls.every((a, i) => ls.every((b, j) => j <= i || Math.hypot(a.x - b.x, a.z - b.z) >= 0.5 * SAND * (a.r + b.r)));
/** Radius of the circle on which chords `c` span `target` rad in total (0 if they can't). */
function solveRing(c: number[], target: number): number {
  const span = (rho: number): number => c.reduce((s, x) => s + 2 * Math.asin(Math.min(1, x / (2 * rho))), 0);
  let lo = Math.max(...c) / 2,
    hi = 1e4;
  if (span(lo) < target) return 0;
  for (let i = 0; i < 50; i++) {
    const m = (lo + hi) / 2;
    if (span(m) > target) lo = m;
    else hi = m;
  }
  return lo;
}
/** Shift a formation (rigidly) into the cell so every ring ends RING_GAP inside; null if it can't fit. */
function fit(ls: Lobe[] | null): Lobe[] | null {
  if (!ls) return null;
  const shift = (v: (l: Lobe) => number): number => {
    const e = (l: Lobe): number => WOBBLE * SAND * l.r + RING_GAP;
    const lo = Math.max(...ls.map((l) => e(l) - v(l))),
      hi = Math.min(...ls.map((l) => CELL - e(l) - v(l)));
    return lo > hi ? NaN : Math.min(Math.max(0, lo), hi);
  };
  const dx = shift((l) => l.x),
    dz = shift((l) => l.z);
  return Number.isNaN(dx + dz) ? null : ls.map((l) => ({ ...l, x: l.x + dx, z: l.z + dz }));
}
/** Lobes along a circle (centre derived so lobe 0 is at (px, pz)); chord i joins lobe i and i+1. */
function onCircle(px: number, pz: number, radii: number[], chords: number[], rho: number, rnd: Rnd): Lobe[] {
  const a0 = rnd() * TAU,
    dir = rnd() < 0.5 ? 1 : -1;
  const bx = px - Math.cos(a0) * rho,
    bz = pz - Math.sin(a0) * rho;
  let a = a0;
  return radii.map((r, i) => {
    const l = { x: bx + Math.cos(a) * rho, z: bz + Math.sin(a) * rho, r };
    a += dir * 2 * Math.asin(Math.min(1, (chords[i] ?? 0) / (2 * rho)));
    return l;
  });
}

/** One try at a plain-cell formation with lobe 0 at (px, pz); null when its geometry fails. */
function plainForm(form: Form, px: number, pz: number, rnd: Rnd): Lobe[] | null {
  if (form === 'twin') {
    const r0 = ri(rnd, 8, 11),
      r1 = ri(rnd, 8, 11),
      a = rnd() * TAU;
    const d = rnd() < 0.5 ? touch(r0, r1, 0.6 + rnd() * 0.25) : chan(r0, r1, 10 + rnd() * 12);
    return [
      { x: px, z: pz, r: r0 },
      { x: px + Math.cos(a) * d, z: pz + Math.sin(a) * d, r: r1 },
    ];
  }
  if (form === 'chain') {
    const n = ri(rnd, 3, 4),
      curv = (rnd() - 0.5) * 0.9,
      alt = rnd() < 0.5 ? 1 : 0;
    let a = rnd() * TAU;
    const out: Lobe[] = [{ x: px, z: pz, r: ri(rnd, 6, 10) }];
    for (let i = 1; i < n; i++) {
      const p = out[i - 1]!,
        r = ri(rnd, 6, 10);
      const d = (i + alt) % 2 ? touch(p.r, r, 0.6 + rnd() * 0.25) : chan(p.r, r, GAP_MIN + 1 + rnd() * 8);
      a += curv + (rnd() - 0.5) * 0.2;
      out.push({ x: p.x + Math.cos(a) * d, z: p.z + Math.sin(a) * d, r });
    }
    return out;
  }
  if (form === 'cove') {
    const radii = Array.from({ length: ri(rnd, 3, 5) }, () => ri(rnd, 6, 10));
    const chords = radii.slice(1).map((r, i) => touch(radii[i]!, r, 0.6 + rnd() * 0.25));
    const rho = solveRing(chords, (200 * Math.PI) / 180);
    // the bay must be wide enough to enter: bay centre clear of every grounding circle by 6 m
    if (!rho || rho - WOBBLE * GROUND * Math.max(...radii) < 6) return null;
    return onCircle(px, pz, radii, chords, rho, rnd);
  }
  // atoll: closed ring with >= 2 navigable gaps, touching elsewhere
  const radii = Array.from({ length: ri(rnd, 5, 6) }, () => ri(rnd, 5, 7));
  const n = radii.length;
  const gaps = new Set<number>();
  while (gaps.size < (rnd() < 0.4 ? 3 : 2)) gaps.add(Math.floor(rnd() * n));
  const chords = radii.map((r, i) => {
    const q = radii[(i + 1) % n]!;
    return gaps.has(i) ? chan(r, q, GAP_MIN + rnd() * 4) : touch(r, q, 0.6 + rnd() * 0.25);
  });
  const rho = solveRing(chords, TAU);
  if (!rho || rho - WOBBLE * GROUND * Math.max(...radii) < 6) return null;
  return onCircle(px, pz, radii, chords, rho, rnd);
}

/** Is a sister islet clear of the +-DOCK_CLEAR sector around the dock bearing (as seen from the city, worst-case wobble)? */
function offDock(city: Lobe, s: Lobe, dockA: number): boolean {
  const d = Math.hypot(s.x - city.x, s.z - city.z);
  const diff = Math.abs(
    Math.atan2(
      Math.sin(Math.atan2(s.z - city.z, s.x - city.x) - dockA),
      Math.cos(Math.atan2(s.z - city.z, s.x - city.x) - dockA),
    ),
  );
  return diff - Math.asin(Math.min(1, (WOBBLE * GROUND * s.r) / d)) >= DOCK_CLEAR;
}

/** One try at a city-cell formation; returns only the sisters (the city is lobe 0). */
function cityForm(form: Form, city: Lobe, dockA: number, rnd: Rnd): Lobe[] {
  const at = (a: number, d: number, r: number): Lobe => ({
    x: city.x + Math.cos(a) * d,
    z: city.z + Math.sin(a) * d,
    r,
  });
  if (form === 'twin') {
    const r = ri(rnd, 7, 11);
    const a = dockA + DOCK_CLEAR + 0.3 + rnd() * (TAU - 2 * DOCK_CLEAR - 0.6);
    return [at(a, chan(city.r, r, 15 + rnd() * 25), r)];
  }
  if (form === 'crescent') {
    // 3-4 overlapping islets arcing behind the city (opposite the dock)
    const radii = Array.from({ length: ri(rnd, 3, 4) }, () => ri(rnd, 7, 11));
    const rho = chan(city.r, Math.max(...radii), 12 + rnd() * 15);
    const chords = radii.slice(1).map((r, i) => touch(radii[i]!, r, 0.6 + rnd() * 0.25));
    const step = chords.map((c) => 2 * Math.asin(Math.min(1, c / (2 * rho))));
    let a = dockA + Math.PI + (rnd() - 0.5) * 0.6 - step.reduce((s, x) => s + x, 0) / 2;
    return radii.map((r, i) => {
      const l = at(a, rho, r);
      a += step[i] ?? 0;
      return l;
    });
  }
  // ring: islets spread over the arc outside the dock sector, >= 30 m apart; the dock side stays open
  const n = ri(rnd, 4, 6),
    r = ri(rnd, 7, 11);
  const a0 = dockA + DOCK_CLEAR + 0.35,
    da = (TAU - 2 * DOCK_CLEAR - 0.7) / (n - 1);
  const rho = Math.max(chan(city.r, r, 12), chan(r, r, 30) / (2 * Math.sin(da / 2))) + rnd() * 8;
  return Array.from({ length: n }, (_, i) => at(a0 + i * da, rho, r));
}

export function islandsInCell(cx: number, cz: number, seed: number, spawn: Point = WORLD_SPAWN): IslandData[] {
  const rng = cellRng(cx, cz, seed);
  // fixed draw order, so a later filter (spawn) never changes the other islands
  const has = rng() < ISLAND_CHANCE;
  // base radius is an integer; a city's is scaled (fractional is fine: geometry is built per island)
  const baseR = 8 + Math.floor(rng() * 15),
    hk = 0.6 + rng() * 0.25;
  let px = LO + rng() * (HI - LO),
    pz = LO + rng() * (HI - LO);
  const peak2 = rng() < 0.5,
    rock = rng() < 0.7,
    rockAng = rng() * Math.PI * 2;
  rng(); // the old cluster chance: kept so later draws don't move (the form comes from FORM_SALT now)
  const extra = 1 + Math.floor(rng() * 2);
  if (!has) return [];
  // separate streams (not `rng`): the draws above stay identical for every island, new draws are only appended
  const cityRng = mulberry32(hash3(hash3(cx, cz, CITY_SALT), seed | 0, CITY_SALT));
  const city = baseR >= CITY_MIN_R && cityRng() < CITY_CHANCE;
  const scale = CITY_SCALE_MIN + cityRng() * (CITY_SCALE_MAX - CITY_SCALE_MIN);
  const sizeU = cityRng(),
    greatK = 1.2 + cityRng() * 0.15;
  const formRng = mulberry32(hash3(hash3(cx, cz, FORM_SALT), seed | 0, FORM_SALT));
  const formU = formRng();
  let r = baseR;
  if (city) {
    px = Math.min(CELL - CITY_MARGIN, Math.max(CITY_MARGIN, px));
    pz = Math.min(CELL - CITY_MARGIN, Math.max(CITY_MARGIN, pz));
    const edge = Math.min(px, CELL - px, pz, CELL - pz);
    r = Math.min(
      Math.max(CITY_R_MIN, baseR * scale * (sizeU < 0.2 ? 0.8 : sizeU < 0.4 ? greatK : 1)),
      CITY_R_MAX,
      (edge - RING_GAP) / (WOBBLE * SAND),
    );
  }

  const ox = cx * CELL,
    oz = cz * CELL;
  let form: Form = 'single';
  let lobes: Lobe[] = [{ x: px, z: pz, r }];
  if (city) {
    const dockA = dockBearing(ox + px, oz + pz, seed);
    const want: Form = formU < 0.5 ? 'single' : formU < 0.7 ? 'twin' : formU < 0.85 ? 'crescent' : 'ring';
    const c = lobes[0]!;
    // a form that doesn't fit (cities near a cell edge) falls back to the other sister forms, then to single
    const tries: Form[] = want === 'single' ? [] : [want, 'twin', 'crescent'];
    search: for (const f of tries)
      for (let att = 0; att < 24; att++) {
        const sis = cityForm(f, c, dockA, formRng);
        const all = [c, ...sis];
        if (sis.every((s) => inside(s) && offDock(c, s, dockA)) && plateausApart(all)) {
          lobes = all;
          form = f;
          break search;
        }
      }
  } else {
    const want: Form =
      formU < 0.45
        ? 'single'
        : formU < 0.6
          ? 'cluster'
          : formU < 0.75
            ? 'twin'
            : formU < 0.87
              ? 'cove'
              : formU < 0.95
                ? 'chain'
                : 'atoll';
    if (want === 'cluster') {
      for (let n = 0; n < extra; n++) {
        for (let attempt = 0; attempt < 12; attempt++) {
          const a = rng() * Math.PI * 2,
            r2 = 5 + Math.floor(rng() * 6);
          const d = WOBBLE * SAND * (r + r2) + 10 + rng() * 50;
          const l = { x: px + Math.cos(a) * d, z: pz + Math.sin(a) * d, r: r2 };
          if (l.x < LO || l.x > HI || l.z < LO || l.z > HI || !inside(l)) continue;
          if (lobes.some((o) => Math.hypot(l.x - o.x, l.z - o.z) < WOBBLE * SAND * (o.r + r2) + 8)) continue;
          lobes.push(l);
          break;
        }
      }
      if (lobes.length > 1) form = 'cluster';
    } else if (want !== 'single') {
      for (let att = 0; att < 24; att++) {
        const ls = fit(plainForm(want, px, pz, formRng));
        if (ls && plateausApart(ls)) {
          lobes = ls;
          form = want;
          break;
        }
      }
    }
  }

  const all: IslandData[] = lobes.map((l, k) => {
    const main = k === 0;
    const rk = formRng(),
      ra = formRng();
    const hr = main ? hk : 0.75;
    return {
      id: `${cx},${cz},${k}`,
      city: main && city,
      form,
      x: ox + l.x,
      z: oz + l.z,
      r: l.r,
      h: Math.round(Math.max(main ? 5 : 4, l.r * hr)),
      peak2: main && peak2,
      rock: main ? rock : rk < 0.5,
      rockAng: main ? rockAng : ra * Math.PI * 2,
    };
  });
  // the spawn filter drops whole groups
  const clear = (i: IslandData): boolean => Math.hypot(i.x - spawn.x, i.z - spawn.z) - SAND * i.r >= SPAWN_CLEAR;
  return all.every(clear) ? all : [];
}

/** Fill `out` (cleared first) with islands whose sand ring is within `radius` of (x, z). */
export function islandsNear(
  x: number,
  z: number,
  radius: number,
  seed: number,
  out: IslandData[],
  spawn: Point = WORLD_SPAWN,
): IslandData[] {
  out.length = 0;
  const x0 = Math.floor((x - radius) / CELL),
    x1 = Math.floor((x + radius) / CELL);
  const z0 = Math.floor((z - radius) / CELL),
    z1 = Math.floor((z + radius) / CELL);
  for (let cz = z0; cz <= z1; cz++)
    for (let cx = x0; cx <= x1; cx++) {
      for (const i of islandsInCell(cx, cz, seed, spawn))
        if (Math.hypot(i.x - x, i.z - z) <= radius + SAND * i.r) out.push(i);
    }
  return out;
}
