// PURE (no three): where the resting gulls of one island sit. A function of (island, seed) only: the same island always has the same birds.
import { cityOf } from '../world/city.ts';
import { GRASS, decorate, inDock } from '../world/decor.ts';
import type { IslandData } from '../world/gen.ts';
import { LIGHTHOUSE_R, lighthouseOf } from '../world/lighthouse.ts';
import { hash3, mulberry32 } from '../world/rng.ts';
import { SHORE, shoreY } from '../world/shore.ts';
import type { ThemeId } from '../world/themes.ts';

export interface PerchSite {
  /** World position of the feet. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** 0 = gull-a, 1 = gull-b. */
  model: number;
  onPalm: boolean;
  /** Idle animation phase / call offset (0..1). */
  phase: number;
}

/** Gulls rest on islands whose shore is within this distance of the boat (and are dropped beyond DESPAWN_RANGE). */
export const GULL_RANGE = 250,
  DESPAWN_RANGE = 330;
/** Palm model: the crown (frond surface) sits at ~0.93 of the 7 m height; y = 0 is the base. */
export const PALM_CROWN = 6.5;
const SALT = 0x6a11;
const MIN_DRY = 0.12;

/** `force` = the debug `?city=` theme override (palms must match the rendered ones). */
export function perchSites(island: IslandData, seed: number, force: ThemeId | null = null): PerchSite[] {
  const { x: cx, z: cz, r } = island;
  const rng = mulberry32(hash3(hash3(Math.round(cx * 4), Math.round(cz * 4), SALT), seed | 0, SALT));
  const rr = (a: number, b: number): number => a + rng() * (b - a);
  const decor = decorate(island, seed, force),
    buildings = cityOf(island, seed, decor, force)?.buildings ?? [];
  const lh = lighthouseOf(island, seed, decor);
  // low quality drops every other palm (islands.ts): only the even ones always exist
  const palms = decor.palms.filter((_, i) => i % 2 === 0);
  const n = 2 + Math.floor(rng() * (1 + Math.min(6, r / 3)));
  const out: PerchSite[] = [];
  for (let i = 0; i < n; i++) {
    const model = rng() < 0.5 ? 0 : 1,
      yaw = rr(0, Math.PI * 2),
      phase = rng();
    if (palms.length && rng() < 0.45) {
      const p = palms[Math.floor(rng() * palms.length)]!;
      const a = rr(0, Math.PI * 2),
        d = rr(0.6, 1.5) * p.scale;
      const base = shoreY(Math.hypot(p.x - cx, p.z - cz) / r);
      out.push({
        x: p.x + Math.cos(a) * d,
        y: base + PALM_CROWN * p.scale,
        z: p.z + Math.sin(a) * d,
        yaw,
        model,
        onPalm: true,
        phase,
      });
      continue;
    }
    for (let t = 0; t < 24; t++) {
      // dry beach between the grass and the waterline
      const rho = rr(GRASS + 0.07, SHORE - 0.04),
        a = rr(0, Math.PI * 2);
      const y = shoreY(rho),
        x = cx + Math.cos(a) * rho * r,
        z = cz + Math.sin(a) * rho * r;
      if (y < MIN_DRY || inDock(decor.dock, x, z, 1.5)) continue;
      if (lh && Math.hypot(lh.x - x, lh.z - z) < LIGHTHOUSE_R + 1) continue;
      if (buildings.some((b) => Math.hypot(b.x - x, b.z - z) < Math.hypot(b.w, b.d) / 2 + 1)) continue;
      out.push({ x, y, z, yaw, model, onPalm: false, phase });
      break;
    }
  }
  return out;
}
