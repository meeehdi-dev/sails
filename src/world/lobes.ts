// PURE helpers for formations (twin/cove/chain/atoll/ring/...): is a point on another lobe of the same cell?
import { islandsInCell, type IslandData } from './gen.ts';
import { SHORE, shoreScale } from './shore.ts';

const NO_SPAWN = { x: -1e9, z: -1e9 }; // the spawn filter drops whole groups, so siblings of a live lobe always exist

/** The other lobes of `i`'s formation (empty for a single island). */
export function siblingsOf(i: IslandData, seed: number): IslandData[] {
  if (i.form === 'single') return [];
  const [cx, cz] = i.id.split(',').map(Number) as [number, number];
  return islandsInCell(cx, cz, seed, NO_SPAWN).filter((o) => o.id !== i.id);
}

/** True if (x, z) is within `pad` m of the waterline of any lobe in `sibs`. */
export function onLand(sibs: readonly IslandData[], x: number, z: number, pad = 0): boolean {
  for (const o of sibs) {
    const d = Math.hypot(x - o.x, z - o.z);
    if (d < o.r * SHORE * shoreScale(o.x, o.z, Math.atan2(z - o.z, x - o.x)) + pad) return true;
  }
  return false;
}

/** Dim buoy spot off a plain island's shore (1.32 waterline radii out), rotated clear of sister lobes; null if boxed in. */
export function buoyAt(d: IslandData, seed: number): { x: number; z: number } | null {
  const sibs = siblingsOf(d, seed),
    R = d.r * SHORE * 1.32;
  for (let k = 0; k < 12; k++) {
    const a = d.rockAng + Math.PI * 0.5 + k * (Math.PI / 6),
      x = d.x + Math.cos(a) * R,
      z = d.z + Math.sin(a) * R;
    if (!onLand(sibs, x, z, 4)) return { x, z };
  }
  return null;
}
