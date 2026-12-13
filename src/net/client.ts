// HTTP client for the game server: timeout, retry with exponential backoff and jitter, every body sanitized.
// Never throws; a failed call resolves to `{ ok: false }`. Pure of globals except the injected `fetch` and `sleep`.
import { parseErrorRes } from '../shared/protocol.ts';

/** Where the server lives. `http` is '' for same-origin (the Vite proxy in dev). */
export interface ServerConfig {
  http: string;
  ws: string;
}

/**
 * `?offline`, or no `VITE_SERVER_URL` outside dev, means offline only (null).
 * An empty `VITE_SERVER_URL` is same-origin: the Vite proxy in dev, a shared host in production.
 */
export function serverConfig(
  env: { VITE_SERVER_URL?: string | undefined; DEV?: boolean | undefined },
  search: string,
  loc: { protocol: string; host: string },
): ServerConfig | null {
  if (new URLSearchParams(search).has('offline')) return null;
  const url = env.VITE_SERVER_URL ?? (env.DEV ? '' : null);
  if (url === null) return null;
  if (url === '') return { http: '', ws: `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/ws` };
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const http = u.origin + u.pathname.replace(/\/+$/, '');
    return { http, ws: http.replace(/^http/, 'ws') + '/ws' };
  } catch {
    return null;
  }
}

/** Equal jitter: half the exponential delay plus a random half, so retries spread out but never fire at once. */
export function backoffDelay(attempt: number, baseMs: number, capMs: number, random: number): number {
  const d = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt));
  return d / 2 + random * (d / 2);
}

export type ClientResult =
  | { ok: true; status: number; data: unknown }
  | { ok: false; status: number; error: string; retryAfterMs: number | null };

export interface RequestOptions {
  body?: unknown;
  token?: string | null;
  /** Extra attempts after the first (default 2 for GET, 0 otherwise: a lost POST may have succeeded). */
  retries?: number;
}

export interface ClientDeps {
  config: ServerConfig;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  timeoutMs?: number;
  baseMs?: number;
  capMs?: number;
}

export interface Client {
  request(method: 'GET' | 'POST' | 'PATCH', path: string, opts?: RequestOptions): Promise<ClientResult>;
}

export function createClient(d: ClientDeps): Client {
  const doFetch = d.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = d.random ?? Math.random;
  const timeoutMs = d.timeoutMs ?? 8000,
    baseMs = d.baseMs ?? 500,
    capMs = d.capMs ?? 8000;

  async function once(method: string, path: string, o: RequestOptions): Promise<ClientResult> {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {};
      if (o.body !== undefined) headers['content-type'] = 'application/json';
      if (o.token) headers.authorization = `Bearer ${o.token}`;
      const res = await doFetch(d.config.http + path, {
        method,
        headers,
        ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
        signal: ac.signal,
      });
      let data: unknown = null;
      try {
        data = await res.json();
      } catch {
        // an empty or non-JSON body is treated as null
      }
      if (res.ok) return { ok: true, status: res.status, data };
      const ra = Number(res.headers.get('retry-after'));
      return {
        ok: false,
        status: res.status,
        error: parseErrorRes(data),
        retryAfterMs: Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 60_000) : null,
      };
    } catch (e) {
      return {
        ok: false,
        status: 0,
        error: ac.signal.aborted ? 'timeout' : String(e).slice(0, 120),
        retryAfterMs: null,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async request(method, path, o = {}) {
      const retries = o.retries ?? (method === 'GET' ? 2 : 0);
      for (let attempt = 0; ; attempt++) {
        const r = await once(method, path, o);
        const retryable = !r.ok && (r.status === 0 || r.status === 429 || r.status >= 500);
        if (r.ok || !retryable || attempt >= retries) return r;
        await sleep(r.retryAfterMs ?? backoffDelay(attempt, baseMs, capMs, random()));
      }
    },
  };
}
