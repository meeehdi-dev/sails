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

/** What a player records on the map. visit: a city's shore; pass: a plain island; sight: a city's light; secret: a hidden spot (cell id); festival: `theme:cityId`. */
export const VISIT_KINDS = ['visit', 'pass', 'sight', 'secret', 'festival'] as const;
export type VisitKind = (typeof VISIT_KINDS)[number];

/** One record as the server keeps it; `hour` (0..24) and `moon` (0..1) are the world clock at `at`. */
export interface VisitRow {
  kind: VisitKind;
  key: string;
  at: number;
  hour: number;
  moon: number;
}
/** Most passes (and most sightings) the server returns; stamps (visits, secrets, festivals) are never cut. */
export const MAX_MARKS = 3000;
const MAX_VISITS = 12_000;

const KEY_MAX = 80;
function rowOf(v: unknown): VisitRow | null {
  const o = obj(v);
  if (!o || !VISIT_KINDS.includes(o.kind as VisitKind) || typeof o.key !== 'string') return null;
  if (o.key.length === 0 || o.key.length > KEY_MAX || !at(o.at)) return null;
  const hour = o.hour,
    moon = o.moon;
  if (typeof hour !== 'number' || !(hour >= 0 && hour <= 24) || typeof moon !== 'number' || !(moon >= 0 && moon <= 1))
    return null;
  return { kind: o.kind as VisitKind, key: o.key, at: o.at, hour, moon };
}

/** `GET /v1/visits`: junk skipped, capped. */
export function parseVisitsRes(v: unknown): VisitRow[] {
  const list = obj(v)?.visits;
  if (!Array.isArray(list)) return [];
  const out: VisitRow[] = [];
  for (const e of list.slice(0, MAX_VISITS) as unknown[]) {
    const r = rowOf(e);
    if (r) out.push(r);
  }
  return out;
}

export interface VisitRes {
  /** False when the server already had this record. */
  isNew: boolean;
  stamp: VisitRow;
  /** Visits and passes only: who found the island first. */
  first: FirstInfo | null;
  you: boolean;
}

/** `POST /v1/visits`. */
export function parseVisitRes(v: unknown): VisitRes | null {
  const o = obj(v);
  const stamp = rowOf(o?.stamp);
  if (!o || !stamp || typeof o.isNew !== 'boolean' || typeof o.you !== 'boolean') return null;
  const first = o.first === null ? null : firstOf(o.first);
  return o.first !== null && !first ? null : { isNew: o.isNew, stamp, first, you: o.you };
}
