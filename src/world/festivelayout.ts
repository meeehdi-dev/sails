// PURE festival decoration layout (no three): the light sprites a celebrating city wears, as a flat float table
// (STRIDE floats per light) relative to the island centre. render/festive.ts animates them in a vertex shader.
// Deterministic from (island, seed, theme). Every theme is a recipe: strings of bulbs between roofs, torches, bonfires,
// paper lanterns on the water, fireflies, a light parade, fireworks.
import type { City } from './city.ts';
import { DOCK_HALF_W, DOCK_LEN, inDock, type Decor } from './decor.ts';
import type { IslandData } from './gen.ts';
import { LIGHTHOUSE_R, lighthouseOf } from './lighthouse.ts';
import { hash3, mulberry32 } from './rng.ts';
import { SHORE, groundY } from './shore.ts';
import { THEMES, type ThemeId } from './themes.ts';

/** Floats per light: A (x, y, z, size) B (r, g, b, kind) C (phase, period, p1, p2) D (dx, dy, dz, dw). */
export const STRIDE = 16;
export const MAX_LIGHTS = 1024;
/** Motion kinds, read by the vertex shader (`kind < n + 0.5`). */
export const KIND = { lamp: 0, flame: 1, water: 2, firefly: 3, parade: 4, firework: 5, halo: 6 } as const;

type RGB = readonly [number, number, number];
interface Recipe {
  palette: readonly RGB[];
  /** Strings of bulbs between neighbouring roofs, lamps on roofs, torches on the beach, bonfires, lanterns on the water. */
  strings: number;
  roofs: number;
  torches: number;
  fires: number;
  fireSize: number;
  water: number;
  flies: number;
  parade: number;
  bursts: number;
}

const R0: Recipe = {
  palette: [[1, 0.8, 0.5]],
  strings: 0,
  roofs: 0,
  torches: 0,
  fires: 0,
  fireSize: 1,
  water: 0,
  flies: 0,
  parade: 0,
  bursts: 0,
};
const r = (o: Partial<Recipe>): Recipe => ({ ...R0, ...o });

export const RECIPES: Record<ThemeId, Recipe> = {
  mossbottom: r({
    palette: [
      [0.6, 1, 0.4],
      [0.45, 0.95, 0.8],
      [1, 0.85, 0.45],
    ],
    strings: 8,
    roofs: 36,
    flies: 130,
  }),
  puerto: r({
    palette: [
      [1, 0.75, 0.2],
      [1, 0.4, 0.5],
      [0.3, 0.85, 0.9],
      [1, 0.55, 0.2],
    ],
    strings: 24,
    roofs: 18,
    torches: 10,
    parade: 16,
    bursts: 2,
  }),
  kyklades: r({
    palette: [
      [1, 0.85, 0.5],
      [0.5, 0.7, 1],
      [1, 1, 0.9],
    ],
    strings: 18,
    torches: 14,
    bursts: 2,
  }),
  motu: r({
    palette: [
      [1, 0.6, 0.25],
      [1, 0.8, 0.4],
    ],
    torches: 26,
    fires: 1,
    fireSize: 1.3,
  }),
  lagoon: r({
    palette: [
      [1, 0.7, 0.35],
      [1, 0.45, 0.35],
      [1, 0.85, 0.55],
    ],
    strings: 22,
    roofs: 26,
    torches: 10,
    water: 56,
  }),
  fjord: r({
    palette: [
      [1, 0.65, 0.3],
      [1, 0.85, 0.55],
    ],
    strings: 6,
    torches: 18,
    fires: 1,
    fireSize: 1.7,
  }),
  sakura: r({
    palette: [
      [1, 0.6, 0.75],
      [1, 0.85, 0.9],
      [1, 0.7, 0.5],
    ],
    strings: 24,
    roofs: 16,
    water: 28,
  }),
  qasr: r({
    palette: [
      [1, 0.78, 0.3],
      [1, 0.9, 0.55],
    ],
    strings: 14,
    roofs: 40,
  }),
  celtic: r({
    palette: [
      [1, 0.6, 0.25],
      [0.6, 1, 0.55],
    ],
    torches: 16,
    fires: 3,
  }),
  sahel: r({
    palette: [
      [1, 0.55, 0.2],
      [1, 0.75, 0.35],
      [0.85, 0.3, 0.2],
    ],
    strings: 10,
    torches: 14,
    fires: 2,
    fireSize: 1.2,
  }),
  cogworth: r({
    palette: [
      [1, 0.7, 0.3],
      [0.55, 0.9, 0.85],
      [1, 0.85, 0.6],
    ],
    strings: 22,
    roofs: 20,
    bursts: 3,
  }),
  neon: r({
    palette: [
      [1, 0.3, 0.65],
      [0.25, 0.9, 1],
      [0.65, 0.45, 1],
    ],
    strings: 20,
    roofs: 30,
    parade: 30,
    bursts: 1,
  }),
};

/** Floats per support beam: A (x0, y0, z0, thickness) B (x1, y1, z1, line?) C (r, g, b, _). A square-section beam between two points. */
export const PSTRIDE = 12;
export const MAX_PROPS = 2048;
export interface Layout {
  /** STRIDE floats per light. */
  data: Float32Array;
  n: number;
  /** PSTRIDE floats per support beam (posts, poles, logs, bulb strings, lantern pads): what every light hangs from or sits on. */
  props: Float32Array;
  np: number;
}
export const newLayout = (): Layout => ({
  data: new Float32Array(MAX_LIGHTS * STRIDE),
  n: 0,
  props: new Float32Array(MAX_PROPS * PSTRIDE),
  np: 0,
});

const WOOD: RGB = [0.42, 0.29, 0.18],
  DARK: RGB = [0.22, 0.16, 0.12],
  ROPE: RGB = [0.62, 0.5, 0.34];
const TAU = Math.PI * 2;
/** Same quantised frequency as the vertex shader's fr(). */
const frq = (f: number): number => Math.floor(f / (TAU / 600) + 0.5) * (TAU / 600);
const fract = (v: number): number => v - Math.floor(v);

/** Base of a moving light's carrier (island-local metres): a parade bearer's feet, or a water lantern's raft (centre). */
export interface MoverPose {
  x: number;
  y: number;
  z: number;
}
/** Metres from a mover's base to its light. */
const LIGHT_Y = { parade: 2.6, water: 0.5 } as const;
/**
 * Where the carrier of a parade or water light is at `clock` (mirrors the vertex shader's motion, so the model stays under its
 * light). `o` = float offset of the light in `d`. Pure, allocation-free.
 */
export function moverAt(d: Float32Array, o: number, clock: number, out: MoverPose): void {
  const per = d[o + 9]!,
    ph = d[o + 8]!;
  if (d[o + 7] === KIND.parade) {
    const a = TAU * fract(clock / per + ph);
    out.x = Math.cos(a) * d[o + 10]!;
    out.z = Math.sin(a) * d[o + 10]!;
    out.y = d[o + 1]! - LIGHT_Y.parade + Math.abs(Math.sin(a * 40)) * 0.35;
  } else {
    const a = TAU * (clock / per) + ph * 40;
    out.x = d[o]! + Math.sin(a) * d[o + 11]!;
    out.z = d[o + 2]! + Math.cos(a) * d[o + 11]!;
    out.y = d[o + 1]! - LIGHT_Y.water + Math.sin(clock * frq(1.3) + ph * 30) * 0.12;
  }
}

/** Stilt lift of a building (m), as drawn in town.ts (ribbon buildings are the tallest case; use it so lights never sit in a wall). */
export const stiltLift = (theme: ThemeId): number => (THEMES[theme].kit.stilts ? 2.6 : 0);
/** Clearance above the eaves for string anchors (m): roofs overhang and rise from the wall top. */
const EAVE = 0.9;
const SALT = 0xfe57;
/** Loop lengths (s) that divide the shader's 600 s clock, so it wraps without a visible jump. */
const DIVS = [5, 6, 8, 10, 12, 15, 20, 24, 30] as const;
const BULBS = 8;

/** Fills (or makes) the table for a celebrating city. */
export function festiveLayout(island: IslandData, seed: number, city: City, decor: Decor, out?: Layout): Layout {
  const lay = out ?? newLayout();
  lay.n = 0;
  lay.np = 0;
  const d = lay.data,
    rc = RECIPES[city.theme],
    pal = rc.palette;
  const rng = mulberry32(hash3(hash3(Math.round(island.x * 4), Math.round(island.z * 4), SALT), seed | 0, SALT));
  const rr = (a: number, b: number): number => a + rng() * (b - a);
  const col = (i: number): RGB => pal[((i % pal.length) + pal.length) % pal.length]!;
  const R = island.r * SHORE,
    cx = island.x,
    cz = island.z;

  function put(
    x: number,
    y: number,
    z: number,
    size: number,
    c: RGB,
    kind: number,
    phase = rng(),
    period = 1,
    p1 = 0,
    p2 = 0,
    dx = 0,
    dy = 0,
    dz = 0,
    dw = 0,
  ): void {
    if (lay.n >= MAX_LIGHTS) return;
    const o = lay.n++ * STRIDE;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = size;
    d[o + 4] = c[0];
    d[o + 5] = c[1];
    d[o + 6] = c[2];
    d[o + 7] = kind;
    d[o + 8] = phase;
    d[o + 9] = period;
    d[o + 10] = p1;
    d[o + 11] = p2;
    d[o + 12] = dx;
    d[o + 13] = dy;
    d[o + 14] = dz;
    d[o + 15] = dw;
  }
  /** One support beam (flag 1 = a thin line: rope, not outlined). */
  function beam(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    t: number,
    c: RGB,
    line = 0,
  ): void {
    if (lay.np >= MAX_PROPS) return;
    const o = lay.np++ * PSTRIDE,
      p = lay.props;
    p[o] = x0;
    p[o + 1] = y0;
    p[o + 2] = z0;
    p[o + 3] = t;
    p[o + 4] = x1;
    p[o + 5] = y1;
    p[o + 6] = z1;
    p[o + 7] = line;
    p[o + 8] = c[0];
    p[o + 9] = c[1];
    p[o + 10] = c[2];
  }
  const post = (x: number, y0: number, y1: number, z: number, t = 0.16, c: RGB = WOOD): void =>
    beam(x, y0, z, x, y1, z, t, c);
  const ground = (x: number, z: number): number => Math.max(0.3, groundY(cx, cz, island.r, cx + x, cz + z));
  const lh = lighthouseOf(island, seed, decor);
  const blocked = (x: number, z: number, pad: number): boolean =>
    inDock(decor.dock, cx + x, cz + z, pad) ||
    (lh !== null && Math.hypot(lh.x - cx - x, lh.z - cz - z) < LIGHTHOUSE_R + 3);

  // --- dock posts and the landmark crown: every celebrating town does these
  if (decor.dock) {
    const sx = Math.sin(decor.dock.yaw),
      sz = Math.cos(decor.dock.yaw);
    for (let k = -2; k <= 2; k++)
      for (const side of [-1, 1]) {
        const a = k * (DOCK_LEN / 5),
          x = decor.dock.x - cx + sx * a + sz * side * DOCK_HALF_W * 0.85,
          z = decor.dock.z - cz + sz * a - sx * side * DOCK_HALF_W * 0.85;
        put(x, 1.9, z, 0.7, col(k + (side > 0 ? 1 : 0)), KIND.lamp);
        post(x, 0.2, 1.8, z, 0.14);
        if (k < 2) {
          // a rope rail to the next post
          const a2 = (k + 1) * (DOCK_LEN / 5);
          beam(x, 1.45, z, x + sx * (a2 - a), 1.45, z + sz * (a2 - a), 0.05, ROPE, 1);
        }
      }
  }
  const lm = city.landmark;
  put(lm.x - cx, lm.y + 17, lm.z - cz, 3.2, col(0), KIND.lamp);
  // a mast through the landmark carries the crown lamp; guy lines from its top pass through the ring lamps down to stakes
  post(lm.x - cx, lm.y + 1, lm.y + 16.7, lm.z - cz, 0.3, DARK);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2,
      lx = lm.x - cx + Math.cos(a) * 5,
      lz = lm.z - cz + Math.sin(a) * 5,
      sx2 = lm.x - cx + Math.cos(a) * 9,
      sz2 = lm.z - cz + Math.sin(a) * 9;
    put(lx, lm.y + 11, lz, 1.2, col(i), KIND.lamp);
    beam(lm.x - cx, lm.y + 16.7, lm.z - cz, lx, lm.y + 11, lz, 0.06, ROPE, 1);
    beam(lx, lm.y + 11, lz, sx2, lm.y + 1.8, sz2, 0.06, ROPE, 1);
    post(sx2, lm.y + 1, lm.y + 2, sz2, 0.18);
  }

  // --- strings of bulbs between roofs (nearest pairs, each roof used at most twice)
  const lift = stiltLift(city.theme);
  const bs = city.buildings,
    used = new Uint8Array(bs.length);
  let strings = 0;
  for (let i = 0; i < bs.length && strings < rc.strings; i++) {
    if (used[i]! >= 2) continue;
    let best = -1,
      bd = 17;
    for (let j = 0; j < bs.length; j++) {
      if (j === i || used[j]! >= 2) continue;
      const dd = Math.hypot(bs[i]!.x - bs[j]!.x, bs[i]!.z - bs[j]!.z);
      if (dd < bd && dd > 7) {
        bd = dd;
        best = j;
      }
    }
    if (best < 0) continue;
    const a = bs[i]!,
      b = bs[best]!;
    used[i]!++;
    used[best]!++;
    strings++;
    // anchors sit on the eave edge facing the other house, above the stilts, the walls and the roof's overhang
    const ang = Math.atan2(b.z - a.z, b.x - a.x),
      ra = Math.hypot(a.w, a.d) / 2 + 0.3,
      rb = Math.hypot(b.w, b.d) / 2 + 0.3;
    const ax = a.x + Math.cos(ang) * ra,
      az = a.z + Math.sin(ang) * ra,
      bx = b.x - Math.cos(ang) * rb,
      bz = b.z - Math.sin(ang) * rb;
    const ay = a.y + lift + a.h + EAVE,
      by = b.y + lift + b.h + EAVE;
    // a pole beside each house holds its end of the string (the first and last bulbs sit on the pole tops)
    post(ax - cx, ground(ax - cx, az - cz) - 0.4, ay + 1.2, az - cz);
    post(bx - cx, ground(bx - cx, bz - cz) - 0.4, by + 1.2, bz - cz);
    let px = 0,
      py = 0,
      pz = 0;
    for (let k = 0; k <= BULBS; k++) {
      const t = k / BULBS,
        x = ax + (bx - ax) * t - cx,
        y = ay + (by - ay) * t - 1.2 * 4 * t * (1 - t) + 1.2,
        z = az + (bz - az) * t - cz;
      put(x, y, z, 0.95, col(strings + k), KIND.lamp);
      if (k > 0) beam(px, py, pz, x, y, z, 0.05, ROPE, 1);
      px = x;
      py = y;
      pz = z;
    }
  }
  // --- lamps on roofs
  for (let i = 0, n = 0; i < bs.length && n < rc.roofs; i += 1 + Math.floor(rng() * 2), n++) {
    const b = bs[i]!;
    const top = b.y + lift + b.h;
    put(b.x - cx, top + 2.6, b.z - cz, 1.9, col(i), KIND.lamp);
    post(b.x - cx, top - 0.3, top + 2.3, b.z - cz, 0.14, DARK); // bracket post, with a lantern cup under the lamp
    post(b.x - cx, top + 2.2, top + 2.5, b.z - cz, 0.5, DARK);
  }
  // --- torches along the beach
  for (let i = 0, tries = 0; i < rc.torches && tries < rc.torches * 3; tries++) {
    const a = (i / rc.torches) * Math.PI * 2 + rr(-0.08, 0.08),
      x = Math.cos(a) * R * 0.9,
      z = Math.sin(a) * R * 0.9;
    if (blocked(x, z, 2)) continue;
    const g = ground(x, z);
    put(x, g + 1.9, z, 1.5, col(i), KIND.flame, rng(), 1, 0, 0);
    post(x, g - 0.3, g + 1.6, z, 0.14);
    post(x, g + 1.5, g + 1.78, z, 0.46, DARK); // the fire bowl
    i++;
  }
  // --- bonfires on the beach opposite the dock
  const away = decor.dock ? Math.atan2(decor.dock.z - cz, decor.dock.x - cx) + Math.PI : rr(0, Math.PI * 2);
  for (let f = 0; f < rc.fires; f++) {
    const a = away + (f - (rc.fires - 1) / 2) * 0.9,
      sc = rc.fireSize;
    let x = 0,
      z = 0,
      ok = false;
    for (let k = 0; k < 8 && !ok; k++) {
      const rad = R * (0.9 + 0.03 * k); // the beach, outside the building ring; creeping toward the waterline
      x = Math.cos(a) * rad;
      z = Math.sin(a) * rad;
      ok = !blocked(x, z, 6) && ground(x, z) > 0.35;
    }
    if (!ok) continue;
    const g = ground(x, z),
      s = sc;
    put(x, g + 2.2 * s, z, 7 * s, [1, 0.5, 0.2], KIND.lamp, rng(), 1); // the glow on the ground and nearby walls
    // a log pile: six logs leaning on each other, two across the bottom
    for (let k = 0; k < 6; k++) {
      const la = (k / 6) * TAU + f;
      beam(x + Math.cos(la) * 1.3 * s, g - 0.1, z + Math.sin(la) * 1.3 * s, x, g + 1.9 * s, z, 0.3 * s, WOOD);
    }
    beam(x - 1.1 * s, g + 0.15, z - 0.2 * s, x + 1.1 * s, g + 0.15, z + 0.2 * s, 0.34 * s, DARK);
    beam(x - 0.2 * s, g + 0.45, z + 1.1 * s, x + 0.2 * s, g + 0.45, z - 1.1 * s, 0.34 * s, DARK);
    for (let k = 0; k < 5; k++)
      put(
        x + rr(-0.6, 0.6) * s,
        g + (0.8 + k * 0.55) * s,
        z + rr(-0.6, 0.6) * s,
        (3.4 - k * 0.45) * s,
        [1, 0.6 - k * 0.07, 0.2],
        KIND.flame,
      );
    for (let k = 0; k < 14; k++)
      put(
        x,
        g + 1.5 * s,
        z,
        0.6,
        [1, 0.7, 0.3],
        KIND.flame,
        rng(),
        [2, 3, 4][Math.floor(rng() * 3)]!,
        1,
        rr(14, 24) * s,
      );
  }
  // --- paper lanterns on the water (never under the dock)
  for (let i = 0, tries = 0; i < rc.water && tries < rc.water * 4; tries++) {
    const a = rr(0, Math.PI * 2),
      rad = R * rr(1.14, 1.95),
      x = Math.cos(a) * rad,
      z = Math.sin(a) * rad;
    if (blocked(x, z, 5)) continue;
    put(x, 0.5, z, rr(0.9, 1.3), col(i), KIND.water, rng(), DIVS[1 + Math.floor(rng() * 3)]!, rr(1.5, 4));
    i++;
  }
  // --- fireflies
  for (let i = 0; i < rc.flies; i++) {
    const a = rr(0, Math.PI * 2),
      rad = R * Math.sqrt(rng()) * 1.2,
      x = Math.cos(a) * rad,
      z = Math.sin(a) * rad;
    put(
      x,
      ground(x, z) + rr(1, 6),
      z,
      0.8,
      col(i),
      KIND.firefly,
      rng(),
      DIVS[1 + Math.floor(rng() * 5)]!,
      rr(0.35, 0.9),
      rr(1.5, 4),
    );
  }
  // --- a soft glow over the whole town, seen from far out at sea
  put(0, 10, 0, R * 0.95, col(0), KIND.halo);
  // --- a parade on a ring around the island
  for (let i = 0; i < rc.parade; i++) {
    const rad = R * 0.95;
    put(0, 2.6, 0, 1.4, col(i), KIND.parade, i / rc.parade, 120, rad, 0.1);
  }
  // --- fireworks over every celebrating island: a rocket and two shells of sparks per burst (a big ball and a smaller inner ring
  // in a second colour), high above the town, staggered by their own loop length and phase
  const bursts = Math.max(rc.bursts, 4);
  for (let b = 0; b < bursts; b++) {
    const a = rr(0, Math.PI * 2),
      rad = R * rr(0, 0.7),
      x = Math.cos(a) * rad,
      z = Math.sin(a) * rad,
      h = rr(150, 230),
      period = DIVS[1 + Math.floor(rng() * 4)]!,
      phase = rng(),
      c = col(b),
      c2 = col(b + 1),
      sc = rr(0.9, 1.25);
    put(x, h, z, 2.4, [1, 0.9, 0.6], KIND.firework, phase, period, ROCKET_S, 1, 0, 0, 0, h);
    for (let k = 0; k < 48; k++) {
      const inner = k >= 30,
        n = inner ? 18 : 30,
        i = inner ? k - 30 : k;
      // an even-ish sphere of directions (Fibonacci), speeds a little varied
      const u = 1 - (2 * (i + 0.5)) / n,
        s = Math.sqrt(1 - u * u),
        ph = i * 2.399963 + (inner ? 1 : 0),
        sp = (inner ? rr(22, 28) : rr(46, 58)) * sc;
      put(
        x,
        h,
        z,
        inner ? 4.2 : 5,
        inner ? c2 : c,
        KIND.firework,
        phase,
        period,
        ROCKET_S,
        0,
        Math.cos(ph) * s * sp,
        u * sp,
        Math.sin(ph) * s * sp,
        h,
      );
    }
  }
  return lay;
}

/** One firework burst of the shared schedule (audio and visuals both read it). World coordinates (x, z), height y in metres. */
export interface Burst {
  /** World seconds at which the shell bursts (the rocket launches `ROCKET_S` earlier). */
  t: number;
  x: number;
  y: number;
  z: number;
  /** Deterministic per-burst integer for the audio's random picks. */
  key: number;
}
/** Rocket flight time (s): the `p1` of every rocket light, so the shader's burst moment is `ROCKET_S` into its loop. */
export const ROCKET_S = 1.8;
export const newBurst = (): Burst => ({ t: 0, x: 0, y: 0, z: 0, key: 0 });

/**
 * Appends to `out[start..]` the bursts of `lay` (an island centred at cx, cz) with t0 <= t < t1, in world seconds, and returns the
 * new count (stops at out.length). Mirrors the vertex shader: a rocket with loop length `per` and phase `ph` bursts whenever
 * fract(t / per + ph) crosses ROCKET_S / per. Pure, allocation-free.
 */
export function burstsBetween(
  lay: Layout,
  cx: number,
  cz: number,
  t0: number,
  t1: number,
  out: Burst[],
  start = 0,
): number {
  let n = start;
  const d = lay.data;
  for (let i = 0; i < lay.n && n < out.length; i++) {
    const o = i * STRIDE;
    if (d[o + 7] !== KIND.firework || d[o + 11]! < 0.5) continue; // sparks and halo are not rockets
    const per = d[o + 9]!,
      ph = d[o + 8]!;
    for (let k = Math.ceil((t0 - ROCKET_S) / per + ph); n < out.length; k++) {
      const t = per * (k - ph) + ROCKET_S;
      if (t >= t1) break;
      const b = out[n++]!;
      b.t = t;
      b.x = cx + d[o]!;
      b.y = d[o + 1]!;
      b.z = cz + d[o + 2]!;
      b.key = hash3(i, k, 77);
    }
  }
  return n;
}
