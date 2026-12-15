// Poem progress as server visit rows (kind 'poem'): `<cityId>:h` heard, `<cityId>:<i>` step i solved, `<cityId>:f` found.
// Pure, erasable TypeScript only (the server imports it).
import type { VisitRow } from '../shared/discoveries.ts';

export type PoemPart = 'h' | 'f' | number;
export interface ParsedPoemKey {
  cityId: string;
  part: PoemPart;
}
export interface PoemProgress {
  heard: boolean;
  /** Length of the contiguous solved run 0..k-1. */
  solved: number;
  found: boolean;
}

export const poemKey = (cityId: string, part: PoemPart): string => `${cityId}:${part}`;

/** Null for anything that is not a well-formed poem key (city ids contain commas, never colons). */
export function parsePoemKey(key: string): ParsedPoemKey | null {
  const i = key.lastIndexOf(':');
  if (i <= 0) return null;
  const cityId = key.slice(0, i),
    p = key.slice(i + 1);
  if (cityId.includes(':')) return null;
  if (p === 'h' || p === 'f') return { cityId, part: p };
  return /^(0|[1-9]\d{0,2})$/.test(p) ? { cityId, part: Number(p) } : null;
}

/** The key whose row must exist before this one is recorded: heard → step 0 → … → last step → found. `steps` is the poem's step count. */
export function poemPrereq(key: ParsedPoemKey, steps: number): string | null {
  if (key.part === 'h') return null;
  if (key.part === 'f') return poemKey(key.cityId, steps - 1);
  return poemKey(key.cityId, key.part === 0 ? 'h' : key.part - 1);
}

export function progressOf(rows: readonly VisitRow[], cityId: string): PoemProgress {
  const have = new Set<string>();
  for (const r of rows) if (r.kind === 'poem') have.add(r.key);
  let solved = 0;
  while (have.has(poemKey(cityId, solved))) solved++;
  return { heard: have.has(poemKey(cityId, 'h')), solved, found: have.has(poemKey(cityId, 'f')) };
}
