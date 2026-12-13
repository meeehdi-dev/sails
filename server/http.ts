import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { BOTTLE_DAILY_MAX } from '../src/shared/bottles.ts';
import { findIsland, parseCells } from '../src/shared/discoveries.ts';
import { bottlesIn, foundBottle, throwBottle } from './bottles.ts';
import { cairnOf, placeStone } from './cairns.ts';
import { lanternsIn, release } from './lanterns.ts';
import { CATCH_POS_FRESH_MS, fishOf, recordCatch } from './catches.ts';
import { placeStar, skyOf } from './sky.ts';
import { validateName } from '../src/shared/names.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import { bearer, newRecoveryCode, newToken, normalizeRecoveryCode, sha256 } from './auth.ts';
import type { Db, Player } from './db.ts';
import { RateLimiter } from './ratelimit.ts';

export type LogFn = (level: 'info' | 'warn' | 'error', msg: string, extra?: Record<string, unknown>) => void;

export interface Config {
  /** Exact origins allowed by CORS; "*" allows any. Empty: no CORS headers. */
  allowedOrigins: string[];
  /** Trust X-Forwarded-For (only behind a reverse proxy that sets it). */
  trustProxy: boolean;
  /** Largest JSON request body, bytes. */
  maxBodyBytes: number;
  /** Dev only (`SKY_DEBUG=1`): skip the "is it twinkling" check on star finds. */
  skyDebug?: boolean;
  /** Dev only (`FISH_DEBUG=1`): skip the time-of-day/weather/moon/festival check on catches. */
  fishDebug?: boolean;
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
  /** Registration and recovery, per client IP (strict: these mint or reset credentials). */
  signupLimit: RateLimiter;
  /** Discovery claims with a recent nearby position, per token. */
  discoveryLimit: RateLimiter;
  /** Claims without one (offline queue, no socket yet): existence check only, so stricter. */
  discoveryLimitStrict: RateLimiter;
  /** Lantern releases, per player. */
  lanternLimit: RateLimiter;
  /** Bottle throws, per player (the daily cap is separate). */
  bottleLimit: RateLimiter;
  /** Bottle finds, per player. */
  bottleFindLimit: RateLimiter;
  /** Cairn stones, per player. */
  cairnLimit: RateLimiter;
  /** Star finds, per player. */
  skyLimit: RateLimiter;
  /** Landed fish, per player. */
  catchLimit: RateLimiter;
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
/** A claim this close (m) to the island's centre, from a fresh position, is plausible. */
export const PLAUSIBLE_M = 1500;
/** Charts show the day of a discovery, not the minute (privacy). */
const DAY_MS = 86_400_000;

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
    discoveryLimitStrict: new RateLimiter({ capacity: 10, perSec: 1 / 20 }),
    lanternLimit: new RateLimiter({ capacity: 5, perSec: 1 / 60 }),
    bottleLimit: new RateLimiter({ capacity: 5, perSec: 1 / 60 }),
    bottleFindLimit: new RateLimiter({ capacity: 10, perSec: 1 / 10 }),
    cairnLimit: new RateLimiter({ capacity: 5, perSec: 1 / 20 }),
    skyLimit: new RateLimiter({ capacity: 5, perSec: 1 / 20 }),
    catchLimit: new RateLimiter({ capacity: 3, perSec: 1 / 20 }),
    positions: new Map(),
    clientIp(req) {
      if (config.trustProxy) {
        const xff = req.headers['x-forwarded-for'];
        const last = (Array.isArray(xff) ? xff.join(',') : (xff ?? '')).split(',').at(-1)?.trim();
        if (last) return last; // the hop our own proxy appended; earlier entries are client-supplied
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
  if (path === '/v1/time' && method === 'GET') return { status: 200, body: { now } };

  if (path === '/v1/players' && method === 'POST') {
    limit(ctx.signupLimit, ctx.clientIp(req), now);
    const name = nameOf(await readJson(req, ctx.config.maxBodyBytes));
    const id = randomUUID(),
      token = newToken(),
      recovery = newRecoveryCode();
    ctx.db.createPlayer({ id, name }, sha256(token), sha256(normalizeRecoveryCode(recovery)!), now);
    return { status: 201, body: { id, name, token, recovery } };
  }
  if (path === '/v1/players/recover' && method === 'POST') {
    limit(ctx.signupLimit, ctx.clientIp(req), now);
    const code = normalizeRecoveryCode((await readJson(req, ctx.config.maxBodyBytes)).code);
    const p = code && ctx.db.playerByRecovery(sha256(code));
    if (!p) throw new HttpError(404, 'Unknown recovery code');
    const token = newToken();
    ctx.db.setToken(p.id, sha256(token)); // the old token stops working
    return { status: 200, body: { id: p.id, name: p.name, token } };
  }
  if (path === '/v1/players/me' && method === 'PATCH') {
    const p = authed(ctx, req);
    const name = nameOf(await readJson(req, ctx.config.maxBodyBytes));
    ctx.db.setName(p.id, name, now);
    return { status: 200, body: { id: p.id, name } };
  }
  if (path === '/v1/discoveries' && method === 'POST') {
    const p = authed(ctx, req);
    const island = findIsland((await readJson(req, ctx.config.maxBodyBytes)).islandId, WORLD_SEED);
    if (!island) throw new HttpError(422, 'Unknown island');
    const pos = ctx.positions.get(p.id);
    const near =
      pos !== undefined &&
      now - pos.at <= POS_FRESH_MS &&
      Math.hypot(pos.x - island.x, pos.z - island.z) <= PLAUSIBLE_M;
    limit(near ? ctx.discoveryLimit : ctx.discoveryLimitStrict, p.id, now);
    ctx.db.claimDiscovery(island.id, p.id, now);
    const d = ctx.db.discoveryOf(island.id)!;
    return { status: 200, body: { first: { name: d.name, at: d.at }, you: d.playerId === p.id } };
  }
  if (path === '/v1/charts' && method === 'GET') {
    const me = req.headers.authorization ? authed(ctx, req) : null;
    const cells = parseCells(new URL(req.url ?? '', 'http://x').searchParams.get('cells'));
    if (!cells) throw new HttpError(422, 'Bad cells');
    const islands = ctx.db
      .discoveriesIn(cells)
      .map((d) => ({ id: d.id, name: d.name, at: Math.floor(d.at / DAY_MS) * DAY_MS, you: d.playerId === me?.id }));
    return { status: 200, body: { islands } };
  }
  if (path === '/v1/lanterns' && method === 'POST') {
    const p = authed(ctx, req);
    limit(ctx.lanternLimit, p.id, now);
    const r = release(ctx.db, p.id, await readJson(req, ctx.config.maxBodyBytes), now);
    if (!r.ok) throw new HttpError(r.status, r.error);
    return { status: 200, body: { releasedAt: r.lantern.releasedAt, seed: r.lantern.seed } };
  }
  if (path === '/v1/lanterns' && method === 'GET') {
    const me = req.headers.authorization ? authed(ctx, req) : null;
    const cells = parseCells(new URL(req.url ?? '', 'http://x').searchParams.get('cells'));
    if (!cells) throw new HttpError(422, 'Bad cells');
    return { status: 200, body: { lanterns: lanternsIn(ctx.db, cells, now, me?.id ?? null) } };
  }
  if (path === '/v1/bottles' && method === 'POST') {
    const p = authed(ctx, req);
    limit(ctx.bottleLimit, p.id, now);
    const r = throwBottle(ctx.db, p.id, await readJson(req, ctx.config.maxBodyBytes), now);
    if (!r.ok) throw new HttpError(r.status, r.error);
    return { status: 200, body: {} };
  }
  if (path === '/v1/bottles' && method === 'GET') {
    const p = authed(ctx, req);
    const cells = parseCells(new URL(req.url ?? '', 'http://x').searchParams.get('cells'));
    if (!cells) throw new HttpError(422, 'Bad cells');
    return { status: 200, body: { bottles: bottlesIn(ctx.db, cells, now, p.id) } };
  }
  if (path === '/v1/bottles/mine' && method === 'GET') {
    const p = authed(ctx, req);
    const left = Math.max(0, BOTTLE_DAILY_MAX - ctx.db.bottlesThrownSince(p.id, now - DAY_MS));
    return { status: 200, body: { ...ctx.db.bottlesMine(p.id), left } };
  }
  const found = /^\/v1\/bottles\/([^/]+)\/found$/.exec(path);
  if (found && method === 'POST') {
    const p = authed(ctx, req);
    limit(ctx.bottleFindLimit, p.id, now);
    const r = foundBottle(ctx.db, p.id, found[1]!, now);
    if (!r.ok) throw new HttpError(r.status, r.error);
    return { status: 200, body: {} };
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
    const r = placeStone(ctx.db, p.id, cairnId(), await readJson(req, ctx.config.maxBodyBytes), now);
    if (!r.ok) throw new HttpError(r.status, r.error);
    return { status: 200, body: { seq: r.seq } };
  }
  if (path === '/v1/sky' && method === 'GET') {
    const me = req.headers.authorization ? authed(ctx, req) : null;
    return { status: 200, body: skyOf(ctx.db, me?.id ?? null) };
  }
  if (path === '/v1/sky/stars' && method === 'POST') {
    const p = authed(ctx, req);
    limit(ctx.skyLimit, p.id, now);
    const r = placeStar(ctx.db, p.id, await readJson(req, ctx.config.maxBodyBytes), now, ctx.config.skyDebug === true);
    if (!r.ok) throw new HttpError(r.status, r.error);
    return { status: 200, body: { completed: r.completed } };
  }
  if (path === '/v1/fish' && method === 'GET') {
    const me = req.headers.authorization ? authed(ctx, req) : null;
    return { status: 200, body: fishOf(ctx.db, me?.id ?? null) };
  }
  if (path === '/v1/catches' && method === 'POST') {
    const p = authed(ctx, req);
    limit(ctx.catchLimit, p.id, now);
    const pos = ctx.positions.get(p.id);
    const r = recordCatch(
      ctx.db,
      p.id,
      await readJson(req, ctx.config.maxBodyBytes),
      now,
      pos !== undefined && now - pos.at <= CATCH_POS_FRESH_MS,
      ctx.config.fishDebug === true,
    );
    if (!r.ok) throw new HttpError(r.status, r.error);
    return { status: 200, body: { first: r.first, count: r.count } };
  }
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
