// PURE city layout (no three): theme, name and buildings of a city island as a function of (island, seed).
// Own RNG stream, so gen.ts / decor.ts draws never change. Called once when an island is built.
import { inDock, decorate, type Decor } from './decor.ts';
import type { IslandData } from './gen.ts';
import { LIGHTHOUSE_R, lighthouseOf } from './lighthouse.ts';
import { hash3, mulberry32 } from './rng.ts';
import { SHORE, groundY } from './shore.ts';
import { themeOf, type LandmarkKind, type RoofKind, type Theme, type ThemeId } from './themes.ts';

export interface Building {
  /** World position of the footprint centre; y is the ground height there. */
  x: number;
  y: number;
  z: number;
  /** Footprint (m) and wall height (m, without the roof). */
  w: number;
  d: number;
  h: number;
  yaw: number;
  roof: RoofKind;
  /** Indices into theme.palette.wall / roof / accent. */
  wall: number;
  roofColor: number;
  accent: number;
  storeys: number;
  /** Window count and a seed choosing which are lit at night. */
  windows: number;
  litSeed: number;
}
export interface Landmark {
  kind: LandmarkKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Footprint radius (m); buildings keep clear of it. */
  radius: number;
}
export interface City {
  id: string;
  theme: ThemeId;
  name: string;
  buildings: Building[];
  landmark: Landmark;
}

export const MAX_BUILDINGS = 120;
/** Clear radius of the landmark (m): the widest drawn landmark (cathedral tower, 6.8 x LM_SCALE 1.5 = 10.2 m) plus a margin. The mound's flat top is this wide. */
export const LANDMARK_R = 11;
/** The mound's foot: buildings keep their whole footprint outside it. */
export const MOUND_FOOT = LANDMARK_R + 2;
/** Building ring band, as a fraction of the waterline radius R = SHORE * r. */
const RING_MIN = 0.2,
  RING_MAX = 0.8,
  SPACING = 9,
  MIN_Y = 0.3,
  SALT = 0xc17a;

const rngOf = (island: IslandData, seed: number): (() => number) =>
  mulberry32(hash3(hash3(Math.round(island.x * 4), Math.round(island.z * 4), SALT), seed | 0, SALT));

/** Deterministic invented name for a city island. */
export function cityName(island: IslandData, seed: number, theme: Theme = themeOf(island, seed)): string {
  const rng = mulberry32(hash3(hash3(Math.round(island.x * 4), Math.round(island.z * 4), SALT + 1), seed | 0, SALT));
  const pick = (a: string[]): string => a[Math.floor(rng() * a.length)]!;
  const n = theme.names;
  return rng() < 0.5 ? pick(n.pre) + pick(n.mid) + pick(n.suf) : pick(n.pre) + pick(n.suf);
}

export function cityOf(island: IslandData, seed: number, decor?: Decor, force: ThemeId | null = null): City | null {
  if (!island.city) return null;
  decor ??= decorate(island, seed, force);
  const theme = themeOf(island, seed, force),
    rng = rngOf(island, seed),
    rr = (a: number, b: number): number => a + rng() * (b - a);
  const { x: cx, z: cz, r } = island;
  const R = SHORE * r;
  const y0 = groundY(cx, cz, r, cx, cz);
  const lh = lighthouseOf(island, seed, decor);
  const landmark: Landmark = {
    kind: theme.kit.landmark,
    x: cx,
    y: y0,
    z: cz,
    yaw: rr(0, Math.PI * 2),
    radius: LANDMARK_R,
  };

  const buildings: Building[] = [];
  const rings = Math.max(2, Math.round(((RING_MAX - RING_MIN) * R) / SPACING));
  const [s0, s1] = theme.kit.storeys;
  for (let i = 0; i < rings && buildings.length < MAX_BUILDINGS; i++) {
    const t = i / (rings - 1),
      rho = R * (RING_MIN + (RING_MAX - RING_MIN) * t);
    const count = Math.floor((2 * Math.PI * rho) / SPACING),
      a0 = rr(0, Math.PI * 2);
    for (let k = 0; k < count && buildings.length < MAX_BUILDINGS; k++) {
      const a = a0 + ((k + rr(-0.3, 0.3)) / count) * Math.PI * 2,
        d0 = rho + rr(-1.5, 1.5);
      const x = cx + Math.cos(a) * d0,
        z = cz + Math.sin(a) * d0;
      const w = rr(4.5, 7.5),
        d = rr(4.5, 7.5),
        half = Math.hypot(w, d) / 2;
      const y = groundY(cx, cz, r, x, z);
      // taller near the centre
      const storeys = Math.max(s0, Math.min(s1, Math.round(s0 + (s1 - s0) * ((1 - t) * 0.8 + rng() * 0.4 - 0.1))));
      const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)]!;
      const roof = pick(theme.kit.roofs);
      const wall = Math.floor(rng() * theme.palette.wall.length),
        roofColor = Math.floor(rng() * theme.palette.roof.length),
        accent = Math.floor(rng() * theme.palette.accent.length),
        yaw = -a + Math.PI / 2 + rr(-0.25, 0.25),
        litSeed = (rng() * 4294967296) >>> 0,
        windows = storeys * (2 + Math.floor(rng() * 3));
      if (y < MIN_Y || Math.hypot(x - cx, z - cz) < MOUND_FOOT + half) continue;
      if (inDock(decor.dock, x, z, half + 2)) continue;
      if (lh && Math.hypot(lh.x - x, lh.z - z) < LIGHTHOUSE_R + half + 2) continue;
      if (decor.palms.some((p) => Math.hypot(p.x - x, p.z - z) < half + 2)) continue;
      if (decor.cliff && Math.hypot(decor.cliff.x - x, decor.cliff.z - z) < half + 9 * decor.cliff.scale) continue;
      if (buildings.some((b) => Math.hypot(b.x - x, b.z - z) < (Math.hypot(b.w, b.d) + Math.hypot(w, d)) / 2 + 0.5))
        continue;
      buildings.push({
        x,
        y,
        z,
        w,
        d,
        h: storeys * 3.2,
        yaw,
        roof,
        wall,
        roofColor,
        accent,
        storeys,
        windows,
        litSeed,
      });
    }
  }
  return { id: island.id, theme: theme.id, name: cityName(island, seed, theme), buildings, landmark };
}
