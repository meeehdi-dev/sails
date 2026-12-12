// PURE lookup of a discovered city by its stored id (`${cx},${cz},${k}`), so a map can place it without the live island set.
import { cityName } from './city.ts';
import { islandsInCell } from './gen.ts';
import { SHORE } from './shore.ts';
import { themeOf, type ThemeId } from './themes.ts';

export interface AtlasCity {
  id: string;
  name: string;
  theme: ThemeId;
  x: number;
  z: number;
  /** Waterline radius (same as NearestCity.radius). */
  r: number;
}

const ID_RE = /^(-?\d{1,9}),(-?\d{1,9}),(\d{1,3})$/;

/** Null for malformed ids, and for ids that no longer resolve to a city island. */
export function cityById(id: string, seed: number, force: ThemeId | null): AtlasCity | null {
  const m = ID_RE.exec(id);
  if (!m) return null;
  const island = islandsInCell(Number(m[1]), Number(m[2]), seed).find((i) => i.id === id);
  if (!island?.city) return null;
  const theme = themeOf(island, seed, force);
  return {
    id,
    name: cityName(island, seed, theme),
    theme: theme.id,
    x: island.x,
    z: island.z,
    r: island.r * SHORE,
  };
}
