// Shared player-bottle wire format and rules: pure, no DOM, erasable TypeScript only (the server imports it).
// A bottle carries preset phrase ids only (shared/phrases.ts), so there is no free text to moderate.
import { obj } from './discoveries.ts';
import { validateName } from './names.ts';
import { MAX_PHRASES, isPhraseId } from './phrases.ts';

/** Client-made id: `p` plus base-36 characters (local bottles start with `b`, so the two never clash). */
export const BOTTLE_ID_RE = /^p[a-z0-9]{8,30}$/;
/** A bottle drifts for 30 days, then is gone. */
export const BOTTLE_LIFE_MS = 30 * 86_400_000;
/** At most this many throws per player per rolling 24 h. */
export const BOTTLE_DAILY_MAX = 3;
/** Most bottles one query returns (newest first). */
export const BOTTLE_QUERY_MAX = 50;
/** The client shows a fetched bottle only when it floats this close (m) to the boat. */
export const BOTTLE_RANGE_M = 600;
/** The 409 text for "someone found it first"; 410 means unknown or expired. */
/** The 409 text for the daily cap (final: the client drops the throw). */
export const DAILY_ERROR = 'Three bottles a day';
export const TAKEN_ERROR = 'Already found';

/** A bottle as `GET /v1/bottles` sends it (`at` = day-rounded throw time). */
export interface WireBottle {
  id: string;
  phrases: string[];
  x: number;
  z: number;
  /** The sender's current name. */
  by: string;
  at: number;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Known phrase ids only, no repeats, at most MAX_PHRASES. */
export const cleanPhrases = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set((v as unknown[]).filter(isPhraseId))].slice(0, MAX_PHRASES) : [];

/** `GET /v1/bottles`: junk entries are skipped, unknown phrase ids dropped, the list is capped. */
export function parseBottlesRes(v: unknown): WireBottle[] {
  const list = obj(v)?.bottles;
  if (!Array.isArray(list)) return [];
  const out: WireBottle[] = [];
  const seen = new Set<string>();
  for (const e of list.slice(0, BOTTLE_QUERY_MAX) as unknown[]) {
    const o = obj(e);
    const name = validateName(o?.by);
    const x = num(o?.x),
      z = num(o?.z),
      at = num(o?.at);
    const phrases = cleanPhrases(o?.phrases);
    if (!o || !name.ok || x === null || z === null || at === null || phrases.length === 0) continue;
    if (typeof o.id !== 'string' || !BOTTLE_ID_RE.test(o.id) || seen.has(o.id)) continue;
    seen.add(o.id);
    out.push({ id: o.id, phrases, x, z, by: name.name, at });
  }
  return out;
}

/** `GET /v1/bottles/mine`: how many you threw, how many were found, and throws left in the rolling 24 h. */
export function parseMine(v: unknown): { thrown: number; found: number; left: number } | null {
  const o = obj(v);
  const thrown = num(o?.thrown),
    found = num(o?.found),
    left = num(o?.left);
  return thrown !== null &&
    found !== null &&
    left !== null &&
    thrown >= 0 &&
    found >= 0 &&
    found <= thrown &&
    left >= 0 &&
    left <= BOTTLE_DAILY_MAX
    ? { thrown, found, left }
    : null;
}
