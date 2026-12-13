// Shared lantern wire format and rules: pure, no DOM, erasable TypeScript only (the server imports it).
import { obj } from './discoveries.ts';
import { validateName } from './names.ts';

export const LANTERN_ID_RE = /^[a-z0-9]{6,32}$/;
/** Most lanterns one query returns (newest first). */
export const LANTERN_QUERY_MAX = 300;
export interface RemoteLantern {
  id: string;
  x: number;
  z: number;
  heading: number;
  /** Server receipt time: world-clock ms. */
  releasedAtMs: number;
  seed: number;
  /** The releaser's current name. */
  by: string;
  you: boolean;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** `POST /v1/lanterns` reply: what the server decided (time and seed) for a lantern we released. */
export function parseLanternAck(v: unknown): { releasedAtMs: number; seed: number } | null {
  const o = obj(v);
  const at = num(o?.releasedAt),
    seed = num(o?.seed);
  return at !== null && seed !== null && at >= 0 && at <= 8.64e15 ? { releasedAtMs: at, seed: Math.trunc(seed) } : null;
}

/** `GET /v1/lanterns`: junk entries are skipped, the list is capped. */
export function parseLanternsRes(v: unknown): RemoteLantern[] {
  const list = obj(v)?.lanterns;
  if (!Array.isArray(list)) return [];
  const out: RemoteLantern[] = [];
  for (const e of list.slice(0, LANTERN_QUERY_MAX) as unknown[]) {
    const o = obj(e);
    const name = validateName(o?.by);
    const x = num(o?.x),
      z = num(o?.z),
      heading = num(o?.heading),
      at = num(o?.releasedAt),
      seed = num(o?.seed);
    if (!o || !name.ok || x === null || z === null || heading === null || at === null || seed === null) continue;
    if (typeof o.id !== 'string' || !LANTERN_ID_RE.test(o.id) || typeof o.you !== 'boolean') continue;
    if (at < 0 || at > 8.64e15) continue;
    out.push({ id: o.id, x, z, heading, releasedAtMs: at, seed: Math.trunc(seed), by: name.name, you: o.you });
  }
  return out;
}
