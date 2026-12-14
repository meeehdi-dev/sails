// The map as the server told us, IN MEMORY ONLY (strictly online: nothing is stored in the browser, offline shows nothing).
// `Charts` is derived from the player's own server-side visits; `SharedCharts` holds everyone's first discoveries.
import { islandsNear } from '../world/gen.ts';
import type { ChartedIsland, FirstInfo, VisitRow } from '../shared/discoveries.ts';

export interface Charts {
  /** City ids whose light was seen but which were never visited. */
  ghost: string[];
  /** Visited city ids. */
  visited: string[];
  /** Uninhabited island ids passed within PASS_M of the shore (world/charting.ts). */
  isles: string[];
  /** Hidden spots found (`cx,cz` of the owning cell). */
  secrets: string[];
}

export const emptyCharts = (): Charts => ({ ghost: [], visited: [], isles: [], secrets: [] });

/** Applies one visit row; a visit turns its ghost solid. Returns true if something changed. */
export function applyVisit(c: Charts, v: Pick<VisitRow, 'kind' | 'key'>): boolean {
  const { key } = v;
  switch (v.kind) {
    case 'visit': {
      if (c.visited.includes(key)) return false;
      const g = c.ghost.indexOf(key);
      if (g >= 0) c.ghost.splice(g, 1);
      c.visited.push(key);
      return true;
    }
    case 'sight':
      if (c.visited.includes(key) || c.ghost.includes(key)) return false;
      c.ghost.push(key);
      return true;
    case 'pass':
      if (c.isles.includes(key)) return false;
      c.isles.push(key);
      return true;
    case 'secret':
      if (c.secrets.includes(key)) return false;
      c.secrets.push(key);
      return true;
    default:
      return false; // festival stamps are not map marks
  }
}

export function chartsOf(rows: readonly VisitRow[]): Charts {
  const c = emptyCharts();
  for (const r of rows) applyVisit(c, r);
  return c;
}

export interface SharedCharts {
  /** Island id -> when the server says you were first. */
  firsts: Record<string, number>;
  /** Island id -> someone else's first discovery. */
  others: Record<string, FirstInfo>;
}

export const emptyShared = (): SharedCharts => ({ firsts: {}, others: {} });

const MAX = 4000;

/** Applies a chart reply (or one discovery). Returns the ids that are new or changed. */
export function mergeCharted(s: SharedCharts, list: readonly ChartedIsland[]): string[] {
  const changed: string[] = [];
  for (const e of list) {
    if (e.you) {
      if (s.firsts[e.id] !== e.at && Object.keys(s.firsts).length < MAX) {
        s.firsts[e.id] = e.at;
        changed.push(e.id);
      }
      if (e.id in s.others) {
        delete s.others[e.id];
        if (!changed.includes(e.id)) changed.push(e.id);
      }
    } else if (!(e.id in s.firsts)) {
      const o = s.others[e.id];
      if ((!o || o.name !== e.name || o.at !== e.at) && (o || Object.keys(s.others).length < MAX)) {
        s.others[e.id] = { name: e.name, at: e.at };
        changed.push(e.id);
      }
    }
  }
  return changed;
}

/** `?charts=demo` (debug): a few ghosts, isles and a visited city around (x, z). Session only. */
export function demoCharts(seed: number, x: number, z: number): Charts {
  const c = emptyCharts();
  const near = islandsNear(x, z, 3000, seed, []);
  const cities = near.filter((i) => i.city),
    plain = near.filter((i) => !i.city);
  if (cities[0]) applyVisit(c, { kind: 'visit', key: cities[0].id });
  for (const i of cities.slice(1, 4)) applyVisit(c, { kind: 'sight', key: i.id });
  for (const i of plain.slice(0, 6)) applyVisit(c, { kind: 'pass', key: i.id });
  return c;
}
