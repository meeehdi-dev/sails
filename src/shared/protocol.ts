// Wire messages shared by client and server: pure, no DOM, erasable TypeScript only.
// Everything arriving from the other side goes through a sanitizer; nothing here throws.

import { validateName } from './names.ts';

/** Auth tokens are 32 random bytes as base64url (43 chars). */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const isToken = (v: unknown): v is string => typeof v === 'string' && TOKEN_RE.test(v);

/** Largest WebSocket message either side accepts, in bytes. */
export const WS_MAX_BYTES = 4096;

export type ClientMsg = { t: 'auth'; token: string } | { t: 'ping'; n: number };

export type ServerMsg =
  | { t: 'welcome'; id: string; name: string; now: number }
  | { t: 'pong'; n: number; now: number }
  | { t: 'error'; reason: string };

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
  return null;
}

// ---- Server responses and server messages, as the client reads them ----

/** Recovery codes look like "K7QMD-2XHVA-PN4TC-8RWJB" (see server/auth.ts). */
const RECOVERY_RE = /^[A-Z2-9]{5}(-[A-Z2-9]{5}){3}$/;
export const isRecoveryCode = (v: unknown): v is string => typeof v === 'string' && RECOVERY_RE.test(v);

const ID_MAX = 64;
const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const id = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= ID_MAX ? v : null);

/** `GET /v1/time`: the server's epoch ms. */
export function parseTimeRes(v: unknown): number | null {
  const now = obj(v)?.now;
  return typeof now === 'number' && Number.isFinite(now) && now > 0 ? now : null;
}

export interface PlayerRes {
  id: string;
  name: string;
  /** Present on register and recover. */
  token: string | null;
  /** Present on register only. */
  recovery: string | null;
}

/** `POST /v1/players`, `POST /v1/players/recover`, `PATCH /v1/players/me`. */
export function parsePlayerRes(v: unknown): PlayerRes | null {
  const o = obj(v);
  const pid = id(o?.id);
  const n = validateName(o?.name);
  if (!o || !pid || !n.ok) return null;
  return {
    id: pid,
    name: n.name,
    token: isToken(o.token) ? o.token : null,
    recovery: isRecoveryCode(o.recovery) ? o.recovery : null,
  };
}

/** The `{error}` body of a failed request, shortened. */
export const parseErrorRes = (v: unknown): string => {
  const e = obj(v)?.error;
  return typeof e === 'string' ? e.slice(0, 120) : '';
};

/** Parses and validates one server message; null for anything malformed. */
export function parseServerMsg(raw: unknown): ServerMsg | null {
  if (typeof raw !== 'string' || raw.length > WS_MAX_BYTES) return null;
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
  return null;
}
