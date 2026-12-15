import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { MAX_MARKS, findIsland, parseCells } from '../src/shared/discoveries.ts';
import type { ServerMsg } from '../src/shared/protocol.ts';
import { dockTip } from '../src/world/dock.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import { cairnOf, placeStone } from './cairns.ts';
import { validateName } from '../src/shared/names.ts';
import { bearer, newToken, sha256 } from './auth.ts';
import type { Db, Player } from './db.ts';
import { RateLimiter } from './ratelimit.ts';
import { isVisitKind, stampOf, targetOf } from './visits.ts';

export type LogFn = (level: 'info' | 'warn' | 'error', msg: string, extra?: Record<string, unknown>) => void;

export interface Config {
  /** Exact origins allowed by CORS; "*" allows any. Empty: no CORS headers. */
  allowedOrigins: string[];
  /** Trust X-Forwarded-For (only behind a reverse proxy that sets it). */
  trustProxy: boolean;
  /** Largest JSON request body, bytes. */
  maxBodyBytes: number;
}

export interface Ctx {
  db: Db;
  config: Config;
  now: () => number;
  log: LogFn;
  /** Every request, per client IP. */
  ipLimit: RateLimiter;
  /** Authenticated requests, per token. */
  tokenLimit: RateLimiter;
  /** Registration, per client IP (strict: this mints credentials). */
  signupLimit: RateLimiter;
  /** Map records (visits, sightings...), per player. */
  discoveryLimit: RateLimiter;
  /** First-discovery pop-ups: per discoverer, and for the whole server (aggregation: a flood stays quiet). */
  announceLimit: RateLimiter;
  announceGlobal: RateLimiter;
  /** Sends a message to every connected player except `exceptId` (with `near`: only those whose fresh position is within r of it); the WebSocket server (attachWs) replaces the no-op. */
  broadcast: (m: ServerMsg, exceptId: string, near?: { x: number; z: number; r: number }) => void;
  /** Cairn stones, per player. */
  cairnLimit: RateLimiter;
  /** Last known boat position per player id; the WebSocket session (S24) fills it. */
  positions: Map<string, PlayerPos>;
  clientIp(req: IncomingMessage): string;
  originAllowed(origin: string): boolean;
}

export interface PlayerPos {
  x: number;
  z: number;
  at: number;
}

/** A position older than this does not vouch for a claim. */
export const POS_FRESH_MS = 60_000;
/** A record this close (m) to the place, from a fresh position, is plausible; a light is seen from farther. */
export const PLAUSIBLE_M = 1500;
const SIGHT_PLAUSIBLE_M = 2100;
/** Charts show the day of a discovery, not the minute (privacy). */
const DAY_MS = 86_400_000;
/** A stone placed on a cairn is pushed to players within this distance (m) of its dock (the client's CAIRN_RANGE is 380 m from the island). */
const CAIRN_LIVE_M = 600;
const RECENT_CHARTS = 400;

export function makeCtx(db: Db, config: Config, log: LogFn, now: () => number = Date.now): Ctx {
  return {
    db,
    config,
    now,
    log,
    ipLimit: new RateLimiter({ capacity: 60, perSec: 2 }),
    tokenLimit: new RateLimiter({ capacity: 30, perSec: 1 }),
    signupLimit: new RateLimiter({ capacity: 5, perSec: 1 / 30 }),
    discoveryLimit: new RateLimiter({ capacity: 20, perSec: 0.5 }),
    announceLimit: new RateLimiter({ capacity: 3, perSec: 1 / 60 }),
    announceGlobal: new RateLimiter({ capacity: 4, perSec: 1 / 5 }),
    broadcast: () => {},
    cairnLimit: new RateLimiter({ capacity: 5, perSec: 1 / 20 }),
    positions: new Map(),
    clientIp(req) {
      if (config.trustProxy) {
        const cf = req.headers['cf-connecting-ip']; // set by Cloudflare, which overwrites client-supplied copies
        if (typeof cf === 'string' && isIP(cf.trim()) !== 0) return cf.trim();
      }
      return req.socket.remoteAddress ?? 'unknown';
    },
    originAllowed: (o) => config.allowedOrigins.includes('*') || config.allowedOrigins.includes(o),
  };
}

class HttpError extends Error {
  readonly status: number;
  readonly retryAfter: number | undefined;
  constructor(status: number, message: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

/** Pathname of a request-target, or null when it does not parse (never throws). */
export function pathOf(target: string | undefined): string | null {
  try {
    return new URL(target ?? '/', 'http://x').pathname;
  } catch {
    return null;
  }
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(text);
}

async function readJson(req: IncomingMessage, max: number): Promise<Record<string, unknown>> {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > max) throw new HttpError(413, 'Body too large');
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > max) throw new HttpError(413, 'Body too large');
      chunks.push(c as Buffer);
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'Request aborted'); // client went away mid-body
  }
  let v: unknown;
  try {
    v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new HttpError(400, 'Expected a JSON object');
  return v as Record<string, unknown>;
}

function limit(rl: RateLimiter, key: string, now: number): void {
  const wait = rl.take(key, now);
  if (wait > 0) throw new HttpError(429, 'Too many requests', wait);
}

function authed(ctx: Ctx, req: IncomingMessage): Player {
  const token = bearer(req.headers.authorization);
  const hash = token && sha256(token);
  if (!hash) throw new HttpError(401, 'Missing token');
  limit(ctx.tokenLimit, hash, ctx.now());
  const p = ctx.db.playerByToken(hash);
  if (!p) throw new HttpError(401, 'Unknown token');
  return p;
}

function nameOf(body: Record<string, unknown>): string {
  const r = validateName(body.name);
  if (!r.ok) throw new HttpError(422, r.reason);
  return r.name;
}

async function route(ctx: Ctx, req: IncomingMessage, path: string): Promise<{ status: number; body: unknown }> {
  const { method } = req;
  const now = ctx.now();
  if (path === '/healthz' && method === 'GET') return { status: 200, body: { ok: true } };
  if (path === '/v1/time' && method === 'GET') return { status: 200, body: { now, epoch: ctx.db.epoch } };

  if (path === '/v1/players' && method === 'POST') {
    limit(ctx.signupLimit, ctx.clientIp(req), now);
    const name = nameOf(await readJson(req, ctx.config.maxBodyBytes));
    const id = randomUUID(),
      token = newToken();
    ctx.db.createPlayer({ id, name }, sha256(token), now);
    return { status: 201, body: { id, name, token } };
  }
  if (path === '/v1/players/me' && method === 'PATCH') {
    const p = authed(ctx, req);
    const name = nameOf(await readJson(req, ctx.config.maxBodyBytes));
    ctx.db.setName(p.id, name, now);
    return { status: 200, body: { id: p.id, name } };
  }
  if (path === '/v1/visits' && method === 'POST') {
    const p = authed(ctx, req);
    const body = await readJson(req, ctx.config.maxBodyBytes);
    if (!isVisitKind(body.kind)) throw new HttpError(422, 'Bad kind');
    const kind = body.kind;
    const t = targetOf(kind, body.key, now);
    if (!t) throw new HttpError(422, 'Unknown place');
    const key = body.key as string;
    if (t.prereq && !ctx.db.visitOf(p.id, kind, t.prereq)) throw new HttpError(409, 'Earlier part missing');
    const pos = ctx.positions.get(p.id);
    const near =
      pos !== undefined &&
      now - pos.at <= POS_FRESH_MS &&
      Math.hypot(pos.x - t.x, pos.z - t.z) <= (kind === 'sight' ? SIGHT_PLAUSIBLE_M : PLAUSIBLE_M);
    if (!near) throw new HttpError(403, 'Too far'); // every record needs a fresh position near the place (the client retries)
    limit(ctx.discoveryLimit, p.id, now);
    const isNew = ctx.db.addVisit(p.id, { kind, key, ...stampOf(now) });
    const stamp = ctx.db.visitOf(p.id, kind, key)!;
    let first = null;
    if (t.claims) {
      if (ctx.db.claimDiscovery(key, p.id, now)) {
        // only a city's first finder is pushed (rate limited); everything else reaches other maps with their periodic fetch
        if (kind === 'visit' && ctx.announceLimit.take(p.id, now) === 0 && ctx.announceGlobal.take('all', now) === 0)
          ctx.broadcast({ t: 'found', id: key, by: p.name, at: Math.floor(now / DAY_MS) * DAY_MS, notify: true }, p.id);
      }
      const d = ctx.db.discoveryOf(key)!;
      first = { name: d.name, at: d.at };
      return { status: 200, body: { isNew, stamp, first, you: d.playerId === p.id } };
    }
    return { status: 200, body: { isNew, stamp, first, you: false } };
  }
  if (path === '/v1/visits' && method === 'GET') {
    const p = authed(ctx, req);
    return { status: 200, body: { visits: ctx.db.visitsOf(p.id, MAX_MARKS) } };
  }
  if (path === '/v1/charts' && method === 'GET') {
    const me = req.headers.authorization ? authed(ctx, req) : null;
    const q = new URL(req.url ?? '', 'http://x').searchParams;
    const cells = q.get('recent') === '1' ? [] : parseCells(q.get('cells'));
    if (!cells) throw new HttpError(422, 'Bad cells');
    // `recent=1`: the newest discoveries anywhere (a client's first look at the shared map); otherwise by cells
    const islands = (cells.length === 0 ? ctx.db.discoveriesRecent(RECENT_CHARTS) : ctx.db.discoveriesIn(cells))
      .filter((d) => findIsland(d.id, WORLD_SEED)?.city) // leftovers of plain islands (pre-V4 passes) are not charted
      .map((d) => ({ id: d.id, name: d.name, at: Math.floor(d.at / DAY_MS) * DAY_MS, you: d.playerId === me?.id }));
    return { status: 200, body: { islands } };
  }
  const cairn = /^\/v1\/cairns\/([^/]+)(\/stones)?$/.exec(path);
  const cairnId = (): string => {
    try {
      return decodeURIComponent(cairn![1]!);
    } catch {
      throw new HttpError(404, 'Unknown cairn');
    }
  };
  if (cairn && !cairn[2] && method === 'GET') {
    const me = req.headers.authorization ? authed(ctx, req) : null;
    const r = cairnOf(ctx.db, cairnId(), me?.id ?? null);
    if (!r.ok) throw new HttpError(r.status, r.error);
    return { status: 200, body: r.body };
  }
  if (cairn && cairn[2] && method === 'POST') {
    const p = authed(ctx, req);
    limit(ctx.cairnLimit, p.id, now);
    const body = await readJson(req, ctx.config.maxBodyBytes),
      cid = cairnId(),
      r = placeStone(ctx.db, p.id, cid, body, now);
    if (!r.ok) throw new HttpError(r.status, r.error);
    const tip = r.isNew ? dockTip(cid, WORLD_SEED, null) : null;
    if (tip)
      ctx.broadcast(
        { t: 'stone', cairn: cid, id: body.id as string, by: p.name, at: Math.floor(now / DAY_MS) * DAY_MS },
        p.id,
        { x: tip.x, z: tip.z, r: CAIRN_LIVE_M },
      );
    return { status: 200, body: { seq: r.seq } };
  }
  // The removed recovery route answers 404 (as an unknown code did) so old cached clients drop their code and register again.
  if (path === '/v1/players/recover') throw new HttpError(404, 'Not found');
  // Removed features: 410 is final for the client's outbox (405/404 would retry forever), so old queued entries drop.
  if (/^\/v1\/(lanterns|bottles|sky|fish|catches|discoveries)(\/|$)/.test(path)) throw new HttpError(410, 'Gone');
  throw new HttpError(
    path.startsWith('/v1/') ? 405 : 404,
    path.startsWith('/v1/') ? 'Method not allowed' : 'Not found',
  );
}

/** Request handler: CORS, per-IP limit, routing, JSON errors and one structured log line per request. */
export function handler(ctx: Ctx): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    const t0 = ctx.now();
    const cors: Record<string, string> = { vary: 'Origin' };
    const origin = req.headers.origin;
    if (origin && ctx.originAllowed(origin)) cors['access-control-allow-origin'] = origin;
    const path = pathOf(req.url);
    if (path === null) {
      send(res, 400, { error: 'Bad request target' }, cors);
      ctx.log('warn', 'req', { method: req.method, path: '?', status: 400, ms: 0 });
      return;
    }
    void (async () => {
      let status = 500;
      try {
        if (req.method === 'OPTIONS') {
          status = origin && ctx.originAllowed(origin) ? 204 : 403;
          res.writeHead(status, {
            ...cors,
            'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
            'access-control-allow-headers': 'authorization, content-type',
            'access-control-max-age': '600',
          });
          res.end();
          return;
        }
        if (path !== '/healthz') limit(ctx.ipLimit, ctx.clientIp(req), t0);
        const r = await route(ctx, req, path);
        status = r.status;
        send(res, status, r.body, cors);
      } catch (e) {
        if (e instanceof HttpError) {
          status = e.status;
          const h = e.retryAfter ? { ...cors, 'retry-after': String(e.retryAfter) } : cors;
          send(res, status, { error: e.message }, h);
          if (req.destroyed) ctx.log('warn', 'aborted', { method: req.method, path });
          if (status === 413) req.destroy(); // stop reading an oversized upload
        } else {
          ctx.log('error', 'unhandled', { err: String(e) });
          send(res, 500, { error: 'Server error' }, cors);
        }
      }
      ctx.log('info', 'req', { method: req.method, path, status, ms: ctx.now() - t0 });
    })();
  };
}
