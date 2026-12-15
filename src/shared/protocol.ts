// Wire messages shared by client and server: pure, no DOM, erasable TypeScript only.
// Everything arriving from the other side goes through a sanitizer; nothing here throws.

import { DEFAULT_BOAT, isBoatId } from '../boat/catalog.ts';
import { STONE_ID_RE } from './cairns.ts';
import { validateName } from './names.ts';

/** Auth tokens are 32 random bytes as base64url (43 chars). */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const isToken = (v: unknown): v is string => typeof v === 'string' && TOKEN_RE.test(v);

/** Largest WebSocket message either side accepts, in bytes. */
export const WS_MAX_BYTES = 4096;

/** Largest server message the client accepts (a snapshot of MAX_SNAP players is ~6 KB). */
export const SERVER_MAX_BYTES = 16_384;
/** Players per snapshot: the nearest ones win. */
export const MAX_SNAP = 32;
/** Positions beyond this are garbage (the world is infinite, but not that big). */
const COORD_MAX = 1e7;
const SPEED_MAX = 20;

/** Gesture budget per player: the server's bucket, mirrored by the client's HUD so it never sends what would be dropped. */
export const GESTURE_BURST = 3,
  GESTURE_PER_SEC = 0.25;

/** 'horn' is retired: still accepted (and relayed) so old clients keep working, but never sent or played. */
export const GESTURE_KINDS = ['horn', 'wave', 'flash', 'anchor'] as const;
export type GestureKind = (typeof GESTURE_KINDS)[number];
const isGesture = (v: unknown): v is GestureKind => GESTURE_KINDS.includes(v as GestureKind);

/** A boat's pose and look, as sent by its owner (5 Hz). */
export interface Fix {
  x: number;
  z: number;
  /** Radians, wrapped to (-π, π]. */
  yaw: number;
  speed: number;
  boat: string;
  lamp: boolean;
  /** Sail hoist 0..1; absent from old clients/servers. */
  hoist?: number;
}
/** One remote boat in a snapshot; `t` is the server time (ms) of its fix. */
export interface PlayerSnap extends Fix {
  id: string;
  name: string;
  t: number;
}

export type ClientMsg =
  | { t: 'auth'; token: string }
  | { t: 'ping'; n: number }
  /** `tp`: a legitimate jump (load, respawn, debug teleport); the server accepts it at most once a minute. */
  | ({ t: 'pos'; tp: boolean } & Fix)
  | { t: 'gesture'; kind: GestureKind };

export type ServerMsg =
  | { t: 'welcome'; id: string; name: string; now: number }
  | { t: 'pong'; n: number; now: number }
  | { t: 'error'; reason: string }
  | { t: 'snap'; players: PlayerSnap[] }
  | { t: 'gesture'; from: string; kind: GestureKind }
  | { t: 'join'; id: string; name: string }
  | { t: 'leave'; id: string }
  /** Someone was first to find an island (`notify`: worth a pop-up; the map updates either way). */
  | { t: 'found'; id: string; by: string; at: number; notify: boolean }
  /** Someone added a stone to a cairn near you (`at` rounded to the day, like the GET). */
  | { t: 'stone'; cairn: string; id: string; by: string; at: number };

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const wrapPi = (a: number): number => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

/** Validates a boat fix from either side: finite, bounded, yaw wrapped, unknown boats become the default. */
export function sanitizeFix(o: Record<string, unknown>): Fix | null {
  const { x, z, yaw, speed } = o;
  if (!finite(x) || !finite(z) || !finite(yaw) || !finite(speed)) return null;
  if (Math.abs(x) > COORD_MAX || Math.abs(z) > COORD_MAX) return null;
  const fix: Fix = {
    x,
    z,
    yaw: wrapPi(yaw),
    speed: Math.min(SPEED_MAX, Math.max(-SPEED_MAX, speed)),
    boat: isBoatId(o.boat) ? o.boat : DEFAULT_BOAT,
    lamp: o.lamp === true,
  };
  if (finite(o.hoist)) fix.hoist = Math.round(Math.min(1, Math.max(0, o.hoist)) * 100) / 100;
  return fix;
}

/** Parses and validates one client message; null for anything malformed. */
export function parseClientMsg(raw: string): ClientMsg | null {
  if (raw.length > WS_MAX_BYTES) return null;
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof m !== 'object' || m === null) return null;
  const o = m as Record<string, unknown>;
  if (o.t === 'auth' && isToken(o.token)) return { t: 'auth', token: o.token };
  if (o.t === 'ping' && typeof o.n === 'number' && Number.isFinite(o.n)) return { t: 'ping', n: o.n };
  if (o.t === 'pos') {
    const f = sanitizeFix(o);
    return f && { t: 'pos', tp: o.tp === true, ...f };
  }
  if (o.t === 'gesture' && isGesture(o.kind)) return { t: 'gesture', kind: o.kind };
  return null;
}

// ---- Server responses and server messages, as the client reads them ----

const ID_MAX = 64;
const ISLAND_ID_RE = /^-?\d{1,9},-?\d{1,9},\d{1,3}$/;
const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const id = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= ID_MAX ? v : null);

/** `GET /v1/time`: the server's epoch ms. */
export function parseTimeRes(v: unknown): number | null {
  const now = obj(v)?.now;
  return typeof now === 'number' && Number.isFinite(now) && now > 0 ? now : null;
}

/** `GET /v1/time` `epoch`: the database's world id (hex, <= 64 chars); null when absent or malformed (old servers). */
export function parseEpoch(v: unknown): string | null {
  const e = obj(v)?.epoch;
  return typeof e === 'string' && /^[0-9a-f]{1,64}$/.test(e) ? e : null;
}

export interface PlayerRes {
  id: string;
  name: string;
  /** Present on register only. */
  token: string | null;
}

/** `POST /v1/players`, `PATCH /v1/players/me`. */
export function parsePlayerRes(v: unknown): PlayerRes | null {
  const o = obj(v);
  const pid = id(o?.id);
  const n = validateName(o?.name);
  if (!o || !pid || !n.ok) return null;
  return {
    id: pid,
    name: n.name,
    token: isToken(o.token) ? o.token : null,
  };
}

/** The `{error}` body of a failed request, shortened. */
export const parseErrorRes = (v: unknown): string => {
  const e = obj(v)?.error;
  return typeof e === 'string' ? e.slice(0, 120) : '';
};

/** Parses and validates one server message; null for anything malformed. */
export function parseServerMsg(raw: unknown): ServerMsg | null {
  if (typeof raw !== 'string' || raw.length > SERVER_MAX_BYTES) return null;
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  const o = obj(m);
  if (!o) return null;
  const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
  if (o.t === 'welcome' && id(o.id) && typeof o.name === 'string' && num(o.now))
    return { t: 'welcome', id: o.id as string, name: o.name.slice(0, 40), now: o.now };
  if (o.t === 'pong' && num(o.n) && num(o.now)) return { t: 'pong', n: o.n, now: o.now };
  if (o.t === 'error' && typeof o.reason === 'string') return { t: 'error', reason: o.reason.slice(0, 120) };
  if (o.t === 'snap' && Array.isArray(o.players)) {
    const players: PlayerSnap[] = [];
    for (const p of o.players.slice(0, MAX_SNAP)) {
      const q = obj(p);
      const f = q && sanitizeFix(q);
      const pid = id(q?.id);
      const n = validateName(q?.name);
      if (f && pid && n.ok && num(q.t)) players.push({ ...f, id: pid, name: n.name, t: q.t });
    }
    return { t: 'snap', players };
  }
  if (o.t === 'gesture' && id(o.from) && isGesture(o.kind))
    return { t: 'gesture', from: o.from as string, kind: o.kind };
  if (o.t === 'join' && id(o.id)) {
    const n = validateName(o.name);
    if (n.ok) return { t: 'join', id: o.id as string, name: n.name };
  }
  if (o.t === 'found' && typeof o.id === 'string' && ISLAND_ID_RE.test(o.id) && num(o.at) && o.at >= 0) {
    const n = validateName(o.by);
    if (n.ok) return { t: 'found', id: o.id, by: n.name, at: o.at, notify: o.notify === true };
  }
  if (
    o.t === 'stone' &&
    typeof o.cairn === 'string' &&
    ISLAND_ID_RE.test(o.cairn) &&
    typeof o.id === 'string' &&
    STONE_ID_RE.test(o.id) &&
    num(o.at) &&
    o.at >= 0 &&
    o.at <= 8.64e15
  ) {
    const n = validateName(o.by);
    if (n.ok) return { t: 'stone', cairn: o.cairn, id: o.id, by: n.name, at: o.at };
  }
  if (o.t === 'leave' && id(o.id)) return { t: 'leave', id: o.id as string };
  return null;
}
