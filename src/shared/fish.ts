// Fish first catch and global counts over the wire: pure, no DOM, erasable TypeScript only (the server imports it).
import { speciesById } from '../fishing/species.ts';
import { obj } from './discoveries.ts';
import { validateName } from './names.ts';

/** A client-made catch id (`c` + 20 base-36 chars is what the client makes; 8-40 URL-safe chars are accepted). */
export const CATCH_ID_RE = /^[A-Za-z0-9_-]{8,40}$/;
/** The 409 text when a catch id belongs to someone else (dropped silently). */
export const CATCH_TAKEN_ERROR = 'Id taken';

export interface WireFish {
  /** Species id. */
  id: string;
  /** Every landed fish of the species, kept or released. */
  count: number;
  /** Absent until a first catch was credited (catches without a live position or over the legend cap still count). */
  first?: { by: string; /** Rounded to the day. */ at: number };
  /** You were the first. */
  you: boolean;
}
export interface FishRes {
  fish: WireFish[];
}

const day = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 8.64e15;

/** Parses the reply defensively; null when the shape is wrong. Junk and unknown species are skipped. */
export function parseFishRes(v: unknown): FishRes | null {
  const o = obj(v);
  if (!o || !Array.isArray(o.fish)) return null;
  const seen = new Set<string>();
  const fish: WireFish[] = [];
  for (const e of o.fish.slice(0, 200) as unknown[]) {
    const f = obj(e);
    const first = obj(f?.first);
    const n = first ? validateName(first.by) : null;
    if (
      !f ||
      (f.first !== undefined && (!first || !n?.ok || !day(first.at))) ||
      typeof f.id !== 'string' ||
      !speciesById(f.id) ||
      seen.has(f.id) ||
      typeof f.count !== 'number' ||
      !Number.isInteger(f.count) ||
      f.count < 1 ||
      f.count > 1e9 ||
      typeof f.you !== 'boolean'
    )
      continue;
    seen.add(f.id);
    fish.push({
      id: f.id,
      count: f.count,
      ...(first && n?.ok ? { first: { by: n.name, at: first.at as number } } : {}),
      you: f.you,
    });
  }
  return { fish };
}

/** The ack of a catch: whether it was the species' first, and the species' count including it. */
export function parseCatchAck(v: unknown): { first: boolean; count: number } | null {
  const o = obj(v);
  return o && typeof o.first === 'boolean' && typeof o.count === 'number' && Number.isFinite(o.count)
    ? { first: o.first, count: o.count }
    : null;
}
