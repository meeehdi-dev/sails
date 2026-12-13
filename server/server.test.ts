import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { WebSocket, type WebSocketServer } from 'ws';
import { sha256 } from './auth.ts';
import { openDb } from './db.ts';
import { handler, makeCtx, type Config, type Ctx } from './http.ts';
import { RateLimiter } from './ratelimit.ts';
import { WS_MAX_BYTES } from '../src/shared/protocol.ts';
import { attachWs, worldAt, type WsOptions } from './world.ts';

let clock = 1_800_000_000_000;
const cfg: Config = { allowedOrigins: ['https://sails.example'], trustProxy: false, maxBodyBytes: 256 };

describe('server', () => {
  let server: Server, base: string, ctx: Ctx, wss: WebSocketServer;
  before(async () => {
    ctx = makeCtx(
      openDb(':memory:'),
      cfg,
      () => {},
      () => clock,
    );
    server = createServer(handler(ctx));
    wss = attachWs(server, ctx);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => {
    wss.close();
    server.closeAllConnections();
    server.close();
    ctx.db.close();
  });
  // Each test moves the clock far ahead so rate-limit buckets start full.
  const fresh = (): void => void (clock += 3_600_000);
  const call = (path: string, init: RequestInit = {}, token?: string) =>
    fetch(base + path, {
      ...init,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
  const register = async (name: string) => {
    const r = await call('/v1/players', { method: 'POST', body: JSON.stringify({ name }) });
    return { r, j: (await r.json()) as { id: string; token: string; recovery: string; name: string } };
  };

  it('serves health and time', async () => {
    fresh();
    assert.deepEqual(await (await call('/healthz')).json(), { ok: true });
    assert.deepEqual(await (await call('/v1/time')).json(), { now: clock });
    assert.equal((await call('/nope')).status, 404);
  });

  it('answers removed feature routes with a final 410', async () => {
    fresh();
    for (const [m, path] of [
      ['POST', '/v1/lanterns'],
      ['GET', '/v1/bottles'],
      ['POST', '/v1/sky/stars'],
    ] as const)
      assert.equal((await call(path, { method: m })).status, 410);
  });

  it('registers, authenticates and renames', async () => {
    fresh();
    const { r, j } = await register('  Ada   Lovelace ');
    assert.equal(r.status, 201);
    assert.equal(j.name, 'Ada Lovelace');
    assert.match(j.token, /^[A-Za-z0-9_-]{43}$/);
    assert.match(j.recovery, /^([A-Z2-9]{5}-){3}[A-Z2-9]{5}$/);
    // only hashes are stored
    assert.equal(ctx.db.playerByToken(j.token), null);
    const patch = (name: string, token?: string) =>
      call('/v1/players/me', { method: 'PATCH', body: JSON.stringify({ name }) }, token);
    assert.equal((await patch('Grace', j.token)).status, 200);
    assert.equal(ctx.db.playerByToken((await import('./auth.ts')).sha256(j.token))?.name, 'Grace');
    assert.equal((await patch('Grace')).status, 401);
    assert.equal((await patch('Grace', 'x'.repeat(43))).status, 401);
    assert.equal((await patch('x', j.token)).status, 422);
  });

  it('filters names and allows duplicates', async () => {
    fresh();
    assert.equal((await register('f u c k')).r.status, 422);
    assert.equal((await register('a')).r.status, 422);
    assert.equal((await register('Same Name')).r.status, 201);
    assert.equal((await register('Same Name')).r.status, 201);
    const bad = await call('/v1/players', { method: 'POST', body: JSON.stringify({ name: 5 }) });
    assert.equal(bad.status, 422);
  });

  it('recovers with a new token and revokes the old one', async () => {
    fresh();
    const { j } = await register('Recover Me');
    const rec = await call('/v1/players/recover', {
      method: 'POST',
      body: JSON.stringify({ code: j.recovery.toLowerCase().replaceAll('-', ' ') }),
    });
    assert.equal(rec.status, 200);
    const n = (await rec.json()) as { id: string; token: string };
    assert.equal(n.id, j.id);
    assert.notEqual(n.token, j.token);
    const me = (token: string) =>
      call('/v1/players/me', { method: 'PATCH', body: JSON.stringify({ name: 'Recovered' }) }, token);
    assert.equal((await me(j.token)).status, 401);
    assert.equal((await me(n.token)).status, 200);
    const wrong = await call('/v1/players/recover', {
      method: 'POST',
      body: JSON.stringify({ code: 'AAAAA-AAAAA-AAAAA-AAAAA' }),
    });
    assert.equal(wrong.status, 404);
  });

  it('caps the body size', async () => {
    fresh();
    const r = await call('/v1/players', { method: 'POST', body: JSON.stringify({ name: 'a'.repeat(1000) }) }).catch(
      () => null,
    );
    if (r) assert.equal(r.status, 413); // the server may also drop the connection mid-upload
    fresh();
    assert.equal((await call('/v1/players', { method: 'POST', body: '{nope' })).status, 400);
  });

  it('rate limits registration per IP', async () => {
    fresh();
    for (let i = 0; i < 5; i++) assert.equal((await register(`Sailor ${i}x`)).r.status, 201);
    const r = await register('Sailor Six');
    assert.equal(r.r.status, 429);
    assert.ok(Number(r.r.headers.get('retry-after')) > 0);
  });

  it('rate limits per token', async () => {
    fresh();
    const { j } = await register('Token Bucket');
    const patch = () => call('/v1/players/me', { method: 'PATCH', body: JSON.stringify({ name: 'Bucket' }) }, j.token);
    for (let i = 0; i < 30; i++) assert.equal((await patch()).status, 200); // frozen clock: no refill
    assert.equal((await patch()).status, 429);
  });

  it('applies CORS from ALLOWED_ORIGINS', async () => {
    fresh();
    const ok = await fetch(base + '/v1/time', { headers: { origin: 'https://sails.example' } });
    assert.equal(ok.headers.get('access-control-allow-origin'), 'https://sails.example');
    const no = await fetch(base + '/v1/time', { headers: { origin: 'https://evil.example' } });
    assert.equal(no.headers.get('access-control-allow-origin'), null);
    const pre = await fetch(base + '/v1/players', { method: 'OPTIONS', headers: { origin: 'https://sails.example' } });
    assert.equal(pre.status, 204);
    const bad = await fetch(base + '/v1/players', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
    assert.equal(bad.status, 403);
  });

  it('authenticates websockets by first message only', async () => {
    fresh();
    const { j } = await register('Socket Pal');
    const ws = (url: string) => new WebSocket(base.replace('http', 'ws') + url);
    const first = (s: WebSocket) =>
      new Promise<{ t: string }>((r) => s.once('message', (d) => r(JSON.parse((d as Buffer).toString()))));
    const b = ws('/ws');
    await new Promise((r) => b.once('open', r));
    b.send(JSON.stringify({ t: 'auth', token: j.token }));
    assert.equal((await first(b)).t, 'welcome');
    b.send(JSON.stringify({ t: 'ping', n: 7 }));
    assert.equal(((await first(b)) as { n?: number }).n, 7);
    b.close();
    // a token in the URL is ignored: the socket stays unauthenticated and times out in the short-timeout test below
    const q = ws(`/ws?token=${j.token}`);
    await new Promise((r) => q.once('open', r));
    q.send(JSON.stringify({ t: 'ping', n: 1 }));
    assert.equal(await new Promise<number>((r) => q.once('close', r)), 4401);
    const c = ws('/ws');
    await new Promise((r) => c.once('open', r));
    c.send(JSON.stringify({ t: 'auth', token: 'y'.repeat(43) }));
    assert.equal(await new Promise<number>((r) => c.once('close', r)), 4401);
  });

  it('websocket origin: foreign refused, same-host (dev proxy) and allowed accepted', async () => {
    fresh();
    const url = base.replace('http', 'ws') + '/ws';
    const tryOrigin = (origin: string) =>
      new Promise<string>((r) => {
        const w = new WebSocket(url, { headers: { origin } });
        w.once('open', () => (w.close(), r('open')));
        w.once('error', () => r('refused'));
      });
    assert.equal(await tryOrigin('https://evil.example'), 'refused');
    assert.equal(await tryOrigin(base), 'open'); // Origin host == Host
    assert.equal(await tryOrigin('https://sails.example'), 'open');
  });

  it('survives malformed request targets', async () => {
    fresh();
    const raw = (req: string) =>
      new Promise<string>((resolve) => {
        const sock = connect((server.address() as AddressInfo).port, '127.0.0.1', () => sock.write(req));
        let out = '';
        sock.on('data', (d) => (out += d));
        sock.on('error', () => {});
        sock.on('close', () => resolve(out));
      });
    assert.match(await raw('GET http://[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'), /^HTTP\/1.1 400/);
    const up = await raw(
      'GET http://[ HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
    );
    assert.doesNotMatch(up, /^HTTP\/1.1 101/);
    assert.deepEqual(await (await call('/healthz')).json(), { ok: true }); // still alive
  });

  it('always sends Vary: Origin', async () => {
    fresh();
    assert.equal((await call('/v1/time')).headers.get('vary'), 'Origin');
  });
});

describe('websocket limits', () => {
  const start = async (opts: Partial<WsOptions>) => {
    const ctx = makeCtx(
      openDb(':memory:'),
      cfg,
      () => {},
      () => clock,
    );
    const server = createServer(handler(ctx));
    const wss = attachWs(server, ctx, opts);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
    const stop = (): void => {
      for (const c of wss.clients) c.terminate();
      wss.close();
      server.closeAllConnections();
      server.close();
      ctx.db.close();
    };
    return { url, stop, ctx };
  };
  const open = (url: string) =>
    new Promise<WebSocket>((resolve, reject) => {
      const w = new WebSocket(url);
      w.once('open', () => resolve(w));
      w.once('error', reject);
      w.once('unexpected-response', (_q, res) => reject(new Error(String(res.statusCode))));
    });
  const closed = (w: WebSocket) => new Promise<number>((r) => w.once('close', r));

  it('closes sockets that never authenticate', async () => {
    const { url, stop } = await start({ authTimeoutMs: 50 });
    const w = await open(url);
    assert.equal(await closed(w), 4408); // distinct from 4401: a timeout is not a bad token
    stop();
  });

  it('caps connections per IP and in total', async () => {
    const { url, stop } = await start({ maxPerIp: 2, maxTotal: 10 });
    const a = await open(url);
    const b = await open(url);
    await assert.rejects(open(url), /503/);
    a.close();
    b.close();
    stop();
    const t = await start({ maxPerIp: 5, maxTotal: 1 });
    const c = await open(t.url);
    await assert.rejects(open(t.url), /503/);
    c.close();
    t.stop();
  });

  it('closes sockets that flood messages or send big frames', async () => {
    const { url, stop, ctx } = await start({ msgBurst: 4, msgPerSec: 0.001 });
    const token = 'z'.repeat(43);
    ctx.db.createPlayer({ id: 'p1', name: 'Flooder' }, sha256(token), sha256('r'), 0);
    const w = await open(url);
    const done = closed(w);
    w.send(JSON.stringify({ t: 'auth', token }));
    for (let i = 0; i < 8; i++) w.send(JSON.stringify({ t: 'ping', n: i }));
    assert.equal(await done, 1008);
    const big = await open(url);
    const d2 = closed(big);
    big.send('x'.repeat(WS_MAX_BYTES + 1));
    assert.equal(await d2, 1009);
    stop();
  });

  it('terminates sockets that stop answering pings', async () => {
    const { url, stop } = await start({ heartbeatMs: 40 });
    const w = new WebSocket(url, { autoPong: false });
    await new Promise((r) => w.once('open', r));
    await closed(w);
    stop();
  });
});

describe('RateLimiter', () => {
  it('bursts, refills and isolates keys', () => {
    const rl = new RateLimiter({ capacity: 2, perSec: 1 });
    assert.equal(rl.take('a', 0), 0);
    assert.equal(rl.take('a', 0), 0);
    assert.equal(rl.take('a', 0), 1);
    assert.equal(rl.take('b', 0), 0);
    assert.equal(rl.take('a', 1000), 0);
    assert.equal(rl.take('a', 1000), 1);
  });
});

describe('world', () => {
  it('reuses the shared clock', () => {
    const c = worldAt(Date.UTC(2026, 0, 1, 0, 12));
    assert.equal(Math.round(c.hour), 12);
  });
});

describe('clientIp', () => {
  const req = (h: Record<string, string>) =>
    ({ headers: h, socket: { remoteAddress: '10.0.0.9' } }) as unknown as import('node:http').IncomingMessage;
  const mk = (trustProxy: boolean) => makeCtx(openDb(':memory:'), { ...cfg, trustProxy }, () => {});
  it('uses a valid cf-connecting-ip only with TRUST_PROXY, ignores X-Forwarded-For', () => {
    const on = mk(true);
    assert.equal(on.clientIp(req({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '1.1.1.1' })), '203.0.113.7');
    assert.equal(on.clientIp(req({ 'cf-connecting-ip': '2001:db8::1' })), '2001:db8::1');
    assert.equal(on.clientIp(req({ 'cf-connecting-ip': 'nope', 'x-forwarded-for': '1.1.1.1' })), '10.0.0.9');
    assert.equal(on.clientIp(req({})), '10.0.0.9');
    assert.equal(mk(false).clientIp(req({ 'cf-connecting-ip': '203.0.113.7' })), '10.0.0.9');
  });
});
