// The shared world as the server sees it. Reuses the client's pure modules (no DOM) so both agree.
import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { WS_MAX_BYTES, isToken, parseClientMsg, type ServerMsg } from '../src/shared/protocol.ts';
import { worldClock, type WorldClock } from '../src/world/clock.ts';
import { sha256 } from './auth.ts';
import { pathOf, type Ctx } from './http.ts';
import { RateLimiter } from './ratelimit.ts';

/** World clock at wall-clock `ms`. */
export const worldAt = (ms: number): WorldClock =>
  worldClock(ms, { worldSec: 0, hour: 0, day: 0, moon: 0, night: false });

export interface WsOptions {
  /** Time to send a valid `auth` message after connecting. */
  authTimeoutMs: number;
  /** Ping interval; a socket that missed the previous pong is terminated. */
  heartbeatMs: number;
  maxTotal: number;
  maxPerIp: number;
  /** Per-socket message budget: burst and refill per second. */
  msgBurst: number;
  msgPerSec: number;
}

const DEFAULTS: WsOptions = {
  authTimeoutMs: 5000,
  heartbeatMs: 30_000,
  maxTotal: 1000,
  maxPerIp: 8,
  msgBurst: 20,
  msgPerSec: 10,
};

const reject = (socket: { end(s: string): void }, line: string): void =>
  socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\n\r\n`);

/** Same-origin handshake: the Origin's host is the host that was asked (the dev proxy rewrites Origin to its target). */
function sameHost(origin: string, host: string | undefined): boolean {
  try {
    return host !== undefined && new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** `/ws` stub: first-message `auth` (never a URL token, which would leak into logs), answers pings. Features arrive in S24. */
export function attachWs(server: HttpServer, ctx: Ctx, opts: Partial<WsOptions> = {}): WebSocketServer {
  const o = { ...DEFAULTS, ...opts };
  const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_BYTES });
  const perIp = new Map<string, number>();
  const alive = new WeakSet<WebSocket>();

  const beat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, o.heartbeatMs);
  beat.unref();
  wss.on('close', () => clearInterval(beat));

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {}); // resets before/while upgrading must not crash the process
    const origin = req.headers.origin;
    if (pathOf(req.url) !== '/ws') return reject(socket, '404 Not Found');
    if (origin !== undefined && !ctx.originAllowed(origin) && !sameHost(origin, req.headers.host))
      return reject(socket, '403 Forbidden');
    const ip = ctx.clientIp(req);
    if (ctx.ipLimit.take(ip, ctx.now()) > 0) return reject(socket, '429 Too Many Requests');
    if (wss.clients.size >= o.maxTotal || (perIp.get(ip) ?? 0) >= o.maxPerIp)
      return reject(socket, '503 Service Unavailable');
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    wss.handleUpgrade(req, socket, head, (ws) => {
      let playerId: string | null = null;
      const msgLimit = new RateLimiter({ capacity: o.msgBurst, perSec: o.msgPerSec });
      const send = (m: ServerMsg): void => ws.send(JSON.stringify(m));
      alive.add(ws);
      ws.on('pong', () => alive.add(ws));
      const timer = setTimeout(() => ws.close(4408, 'auth timeout'), o.authTimeoutMs);
      ws.on('close', () => {
        clearTimeout(timer);
        const n = (perIp.get(ip) ?? 1) - 1;
        if (n <= 0) perIp.delete(ip);
        else perIp.set(ip, n);
      });
      ws.on('error', (e) => ctx.log('warn', 'ws error', { err: e.message }));
      ws.on('message', (data, isBinary) => {
        if (isBinary || msgLimit.take('m', ctx.now()) > 0) return ws.close(1008, 'policy');
        const m = parseClientMsg(Buffer.from(data as Buffer).toString());
        if (!m) return ws.close(1008, 'bad message');
        if (playerId === null) {
          const p = m.t === 'auth' && isToken(m.token) ? ctx.db.playerByToken(sha256(m.token)) : null;
          if (!p) {
            send({ t: 'error', reason: 'bad token' });
            return ws.close(4401, 'unauthorized');
          }
          playerId = p.id;
          clearTimeout(timer);
          send({ t: 'welcome', id: p.id, name: p.name, now: ctx.now() });
        } else if (m.t === 'ping') send({ t: 'pong', n: m.n, now: ctx.now() });
      });
    });
  });
  return wss;
}
