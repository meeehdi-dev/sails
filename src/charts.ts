// Per-seed chart marks under their own localStorage key: city lights seen at night (ghost), cities visited,
// and uninhabited islands passed. Sanitized, capped, never throws.
import { islandsNear } from './world/gen.ts';
import { readSeeded, writeSeeded } from './store.ts';

export const CHARTS_KEY = 'sails:charts';

export interface Charts {
  /** City ids whose light was seen but which were never visited. */
  ghost: string[];
  /** Visited city ids. */
  visited: string[];
  /** Uninhabited island ids passed within 300 m. */
  isles: string[];
  /** Hidden spots found (`cx,cz` of the owning cell). */
  secrets: string[];
}

const MAX_IDS = 2000,
  ID_RE = /^-?\d{1,9},-?\d{1,9},\d{1,3}$/,
  SECRET_RE = /^-?\d{1,9},-?\d{1,9}$/;

function ids(raw: unknown, skip: ReadonlySet<string>, re = ID_RE): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const v of raw) {
    if (typeof v === 'string' && re.test(v) && !skip.has(v)) seen.add(v);
    if (seen.size >= MAX_IDS) break;
  }
  return [...seen];
}

/** Junk is dropped; a visited city is never also a ghost. */
export function sanitizeCharts(raw: unknown): Charts {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const visited = ids(o.visited, new Set());
  const v = new Set(visited);
  return {
    visited,
    ghost: ids(o.ghost, v),
    isles: ids(o.isles, new Set()),
    secrets: ids(o.secrets, new Set(), SECRET_RE),
  };
}

export const loadCharts = (seed: number, storage?: Storage | null): Charts =>
  readSeeded(CHARTS_KEY, seed, sanitizeCharts, storage);

export const saveCharts = (seed: number, charts: Charts, storage?: Storage | null): boolean =>
  writeSeeded(CHARTS_KEY, seed, sanitizeCharts(charts), storage);

/** Returns true if something changed. A visit turns its ghost solid (removes it). */
export function chartVisited(c: Charts, id: string): boolean {
  if (c.visited.includes(id) || c.visited.length >= MAX_IDS) return false;
  const g = c.ghost.indexOf(id);
  if (g >= 0) c.ghost.splice(g, 1);
  c.visited.push(id);
  return true;
}
export function chartGhost(c: Charts, id: string): boolean {
  if (c.visited.includes(id) || c.ghost.includes(id) || c.ghost.length >= MAX_IDS) return false;
  c.ghost.push(id);
  return true;
}
export function chartIsle(c: Charts, id: string): boolean {
  if (c.isles.includes(id) || c.isles.length >= MAX_IDS) return false;
  c.isles.push(id);
  return true;
}

export function chartSecret(c: Charts, id: string): boolean {
  if (c.secrets.includes(id) || c.secrets.length >= MAX_IDS) return false;
  c.secrets.push(id);
  return true;
}

/** `?charts=demo` (debug): a few ghosts, isles and a visited city around (x, z). Never saved. */
export function demoCharts(seed: number, x: number, z: number): Charts {
  const c: Charts = { ghost: [], visited: [], isles: [], secrets: [] };
  const near = islandsNear(x, z, 3000, seed, []);
  const cities = near.filter((i) => i.city),
    plain = near.filter((i) => !i.city);
  if (cities[0]) chartVisited(c, cities[0].id);
  for (const i of cities.slice(1, 4)) chartGhost(c, i.id);
  for (const i of plain.slice(0, 6)) chartIsle(c, i.id);
  return c;
}
