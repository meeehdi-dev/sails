// The shared map as this browser knows it, per seed: islands where you were first (★) and islands others found first (◌).
// Filled from POST /v1/discoveries and GET /v1/charts replies; sanitized, capped, never throws.
import { parseChartsRes, type ChartedIsland, type FirstInfo } from './shared/discoveries.ts';
import { readSeeded, writeSeeded } from './store.ts';

export const SHARED_KEY = 'sails:shared';
const MAX = 2000;

export interface SharedCharts {
  /** Island id -> when the server says you were first. */
  firsts: Record<string, number>;
  /** Island id -> someone else's first discovery. */
  others: Record<string, FirstInfo>;
}

export const emptyShared = (): SharedCharts => ({ firsts: {}, others: {} });

export function sanitizeShared(raw: unknown): SharedCharts {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const out = emptyShared();
  const firsts = typeof o.firsts === 'object' && o.firsts !== null ? Object.entries(o.firsts) : [];
  const others = typeof o.others === 'object' && o.others !== null ? Object.entries(o.others) : [];
  const list: ChartedIsland[] = parseChartsRes({
    islands: [
      ...firsts.map(([id, at]) => ({ id, at, name: 'You', you: true })),
      ...others.map(([id, v]) => ({ id, ...(v as object), you: false })),
    ],
  });
  for (const e of list.slice(0, MAX)) {
    if (e.you) out.firsts[e.id] = e.at;
    else out.others[e.id] = { name: e.name, at: e.at };
  }
  return out;
}

export const loadShared = (seed: number, storage?: Storage | null): SharedCharts =>
  readSeeded(SHARED_KEY, seed, sanitizeShared, storage);
export const saveShared = (seed: number, s: SharedCharts, storage?: Storage | null): boolean =>
  writeSeeded(SHARED_KEY, seed, sanitizeShared(s), storage);

/** Applies a chart reply (or one discovery result). Returns true if anything changed. */
export function mergeCharted(s: SharedCharts, list: readonly ChartedIsland[]): boolean {
  let changed = false;
  for (const e of list) {
    if (e.you) {
      if (s.firsts[e.id] !== e.at && Object.keys(s.firsts).length < MAX) {
        s.firsts[e.id] = e.at;
        changed = true;
      }
      if (e.id in s.others) {
        delete s.others[e.id];
        changed = true;
      }
    } else if (!(e.id in s.firsts)) {
      const o = s.others[e.id];
      if ((!o || o.name !== e.name || o.at !== e.at) && (o || Object.keys(s.others).length < MAX)) {
        s.others[e.id] = { name: e.name, at: e.at };
        changed = true;
      }
    }
  }
  return changed;
}
