// Wire messages shared by client and server: pure, no DOM, erasable TypeScript only.
// Everything arriving from the other side goes through a sanitizer; nothing here throws.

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
