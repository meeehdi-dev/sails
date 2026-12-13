// Shared map wire format and validation: pure, no DOM, erasable TypeScript only (the server imports it).
import { islandsInCell, type IslandData } from '../world/gen.ts';
import { validateName } from './names.ts';

const ID_RE = /^(-?\d{1,9}),(-?\d{1,9}),(\d{1,3})$/;
export const MAX_CHART_CELLS = 64;
const CELL_LIMIT = 1_000_000;

/** The island with this id on this seed (existence check), or null for anything malformed or not generated. */
export function findIsland(id: unknown, seed: number): IslandData | null {
  const m = typeof id === 'string' ? ID_RE.exec(id) : null;
  return m ? (islandsInCell(Number(m[1]), Number(m[2]), seed).find((i) => i.id === id) ?? null) : null;
}

export type CellRef = readonly [cx: number, cz: number];

/** `cells=cx:cz,cx:cz`: bounded, deduplicated; null for malformed or oversized lists. */
export function parseCells(raw: string | null): CellRef[] | null {
  if (!raw || raw.length > MAX_CHART_CELLS * 24) return null;
  const parts = raw.split(',');
  if (parts.length > MAX_CHART_CELLS) return null;
  const seen = new Set<string>();
  const out: CellRef[] = [];
  for (const p of parts) {
    const m = /^(-?\d{1,7}):(-?\d{1,7})$/.exec(p);
    if (!m) return null;
    const cx = Number(m[1]),
      cz = Number(m[2]);
    if (Math.abs(cx) > CELL_LIMIT || Math.abs(cz) > CELL_LIMIT) return null;
    if (!seen.has(p)) {
      seen.add(p);
      out.push([cx, cz]);
    }
  }
  return out;
}

export const cellsParam = (cells: readonly CellRef[]): string => cells.map(([x, z]) => `${x}:${z}`).join(',');

export interface FirstInfo {
  name: string;
  at: number;
}
export interface DiscoveryRes {
  first: FirstInfo;
  you: boolean;
}
export interface ChartedIsland extends FirstInfo {
  id: string;
  you: boolean;
}

export const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const at = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 8.64e15;

function firstOf(v: unknown): FirstInfo | null {
  const o = obj(v);
  const n = validateName(o?.name);
  return o && n.ok && at(o.at) ? { name: n.name, at: o.at } : null;
}

/** `POST /v1/discoveries`. */
export function parseDiscoveryRes(v: unknown): DiscoveryRes | null {
  const o = obj(v);
  const first = firstOf(o?.first);
  return o && first && typeof o.you === 'boolean' ? { first, you: o.you } : null;
}

/** `GET /v1/charts`: junk entries are skipped, the list is capped. */
export function parseChartsRes(v: unknown): ChartedIsland[] {
  const list = obj(v)?.islands;
  if (!Array.isArray(list)) return [];
  const out: ChartedIsland[] = [];
  for (const e of list.slice(0, MAX_CHART_CELLS * 4) as unknown[]) {
    const f = firstOf(e);
    const o = obj(e);
    if (f && o && typeof o.id === 'string' && ID_RE.test(o.id) && typeof o.you === 'boolean')
      out.push({ id: o.id, you: o.you, ...f });
  }
  return out;
}
