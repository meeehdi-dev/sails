// Own stones per cairn in localStorage (global key, sanitized, capped) and the merge with the server's stack (S26 feeds `remote`).
import { MAX_DATE } from '../discovered.ts';
import { validateName } from '../shared/names.ts';
import { readGlobal, writeGlobal } from '../store.ts';
import type { Stone } from './stack.ts';

export const CAIRNS_KEY = 'sails:cairns';
/** Own stones kept per cairn, and cairns kept. */
export const OWN_CAP = 2000,
  CAIRN_CAP = 200;
export const FALLBACK_NAME = 'A sailor';

/** A stone you placed: when (ms since epoch) and the name you had then. */
export interface OwnStone {
  id: string;
  at: number;
  by: string;
}
/** A stone from the server's stack; `mine` is true for stones placed by this player. */
export interface RemoteStone {
  id: string;
  at: number;
  by: string;
  mine: boolean;
}
export type OwnStones = Map<string, OwnStone[]>;

/** The founding stone every cairn starts with: oldest, placed by nobody in particular. */
export const FOUNDING: Stone = { id: null, by: null, at: 0, mine: false };

const ID = /^[A-Za-z0-9_-]{8,40}$/;
export const validId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);
/** A fresh random stone id (128 bits, base 36). */
export function newStoneId(): string {
  const b = crypto.getRandomValues(new Uint32Array(4));
  return Array.from(b, (n) => n.toString(36).padStart(7, '0')).join('');
}

export function sanitizeOwn(raw: unknown): OwnStones {
  const out: OwnStones = new Map();
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [id, list] of Object.entries(raw)) {
    if (out.size >= CAIRN_CAP) break;
    if (id.length > 40 || !Array.isArray(list)) continue;
    const stones: OwnStone[] = [];
    const seen = new Set<string>();
    for (const v of list as unknown[]) {
      const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>,
        at = o['at'];
      if (!validId(o['id']) || seen.has(o['id']) || typeof at !== 'number' || !Number.isFinite(at)) continue;
      if (at < 0 || at > MAX_DATE) continue;
      seen.add(o['id']);
      const n = validateName(o['by']);
      stones.push({ id: o['id'], at, by: n.ok ? n.name : FALLBACK_NAME });
    }
    if (stones.length) out.set(id, stones.slice(-OWN_CAP));
  }
  return out;
}

export const loadOwn = (storage?: Storage | null): OwnStones => readGlobal(CAIRNS_KEY, sanitizeOwn, storage);

export function saveOwn(own: OwnStones, storage?: Storage | null): boolean {
  const o: Record<string, OwnStone[]> = {};
  for (const [id, l] of [...own].slice(-CAIRN_CAP)) o[id] = l.slice(-OWN_CAP);
  return writeGlobal(CAIRNS_KEY, o, storage);
}

/** The stack, oldest first: the founding stone, the server's stones in the server's order, then your stones it hasn't acknowledged yet (matched by id), in the order you placed them. */
export function mergeStones(own: readonly OwnStone[], remote: readonly RemoteStone[]): Stone[] {
  const known = new Set<string>(),
    out: Stone[] = [FOUNDING];
  for (const r of remote)
    if (!known.has(r.id)) {
      known.add(r.id);
      out.push({ id: r.id, by: r.by, at: r.at, mine: r.mine });
    }
  for (const o of own)
    if (!known.has(o.id)) {
      known.add(o.id);
      out.push({ id: o.id, by: o.by, at: o.at, mine: true });
    }
  return out;
}
