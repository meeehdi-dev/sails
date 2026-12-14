// PURE cairn site: on the city dock's planks near the shore end, centred on the dock's axis so the boat's side berth (boat/moor.ts)
// and the approach to the tip stay free. Cached per (seed, force); the lookup runs decorate().
import { CAIRN_R } from './stack.ts';
import { DOCK_LEN } from '../world/decor.ts';
import { DOCK_DECK_Y, dockOf } from '../world/dock.ts';
import type { ThemeId } from '../world/themes.ts';

export interface CairnSite {
  x: number;
  /** Height of the dock deck: the base of the lowest stone. */
  y: number;
  z: number;
  /** Bearing (rad) from the cairn toward the sea (along the dock to its tip). */
  seaward: number;
}

/** Keep-clear radius (m) around the site: the widest a pile ever gets (stack.ts caps its radius; bigger piles grow taller). */
export const CLEAR = CAIRN_R;
/** Distance (m) from the dock's centre toward the shore, so the pile's inland edge sits just inside the dock's root. */
export const SITE_ALONG = -(DOCK_LEN / 2 - CLEAR - 0.25);

/** The cairn site of city `id`, or null when it is not a city with a dock. */
export function cairnSite(id: string, seed: number, force: ThemeId | null): CairnSite | null {
  const d = dockOf(id, seed, force);
  if (!d) return null;
  const sx = Math.sin(d.yaw),
    sz = Math.cos(d.yaw);
  return { x: d.x + sx * SITE_ALONG, y: DOCK_DECK_Y - 0.04, z: d.z + sz * SITE_ALONG, seaward: Math.atan2(sx, sz) };
}
