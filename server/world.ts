// The shared world as the server sees it. Reuses the client's pure modules (no DOM) so both agree.
import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { WS_MAX_BYTES, isToken, parseClientMsg, type ServerMsg } from '../src/shared/protocol.ts';
import { worldClock, type WorldClock } from '../src/world/clock.ts';
import { sha256 } from './auth.ts';
import { POS_FRESH_MS, pathOf, type Ctx } from './http.ts';
import { Presence, type Entry } from './presence.ts';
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
  /** Presence snapshot interval. */
  snapMs: number;
  /** Snapshots and gestures are skipped for a socket with more than this queued (a slow reader must not grow memory). */
  maxBuffered: number;
}

const DEFAULTS: WsOptions = {
  authTimeoutMs: 5000,
  heartbeatMs: 30_000,
  maxTotal: 1000,
  maxPerIp: 8,
  msgBurst: 20,
  msgPerSec: 10,
  snapMs: 200,
  maxBuffered: 64 * 1024,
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

/** `/ws`: first-message `auth` (never a URL token, which would leak into logs), pings, live presence and gestures. */
export function attachWs(server: HttpServer, ctx: Ctx, opts: Partial<WsOptions> = {}): WebSocketServer {
  const o = { ...DEFAULTS, ...opts };
  const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_BYTES });
  const perIp = new Map<string, number>();
  const alive = new WeakSet<WebSocket>();
  const ids = new WeakMap<WebSocket, string>();
  const presence = new Presence(ctx.positions, ctx.now);
  const snaps = setInterval(() => presence.tick(), o.snapMs);
  snaps.unref();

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
  ctx.broadcast = (m, exceptId, near) => {
    const text = JSON.stringify(m),
      now = ctx.now();
    for (const ws of wss.clients) {
      const id = ids.get(ws);
      if (ws.readyState !== ws.OPEN || id === undefined || id === exceptId || ws.bufferedAmount > o.maxBuffered)
        continue;
      if (near) {
        const p = ctx.positions.get(id);
        if (!p || now - p.at > POS_FRESH_MS || Math.hypot(p.x - near.x, p.z - near.z) > near.r) continue;
      }
      ws.send(text);
    }
  };
  wss.on('close', () => {
    clearInterval(beat);
    clearInterval(snaps);
  });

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
      let me: Entry | null = null;
      const msgLimit = new RateLimiter({ capacity: o.msgBurst, perSec: o.msgPerSec });
      const send = (m: ServerMsg): void => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
      };
      alive.add(ws);
      ws.on('pong', () => alive.add(ws));
      const timer = setTimeout(() => ws.close(4408, 'auth timeout'), o.authTimeoutMs);
      ws.on('close', () => {
        clearTimeout(timer);
        if (me) presence.remove(me);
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
          ids.set(ws, p.id);
          me = presence.add(p.id, p.name, (msg) => {
            if ((msg.t === 'snap' || msg.t === 'gesture') && ws.bufferedAmount > o.maxBuffered) return;
            send(msg);
          });
          clearTimeout(timer);
          send({ t: 'welcome', id: p.id, name: p.name, now: ctx.now() });
        } else if (m.t === 'ping') send({ t: 'pong', n: m.n, now: ctx.now() });
        else if (me && m.t === 'pos') presence.update(me, m, m.tp);
        else if (me && m.t === 'gesture') presence.gesture(me, m.kind);
      });
    });
  });
  return wss;
}
