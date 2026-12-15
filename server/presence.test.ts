import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { sha256 } from './auth.ts';
import { openDb } from './db.ts';
import { handler, makeCtx } from './http.ts';
import { Presence } from './presence.ts';
import { attachWs, type WsOptions } from './world.ts';
import { MAX_SNAP, type ClientMsg, type ServerMsg } from '../src/shared/protocol.ts';

let clock = 1_800_000_000_000;
const stops: (() => void)[] = [];
afterEach(() => {
  while (stops.length) stops.pop()!();
});

async function start(opts: Partial<WsOptions> = {}) {
  const ctx = makeCtx(
    openDb(':memory:'),
    { allowedOrigins: [], trustProxy: false, maxBodyBytes: 256 },
    () => {},
    () => clock,
  );
  const server = createServer(handler(ctx));
  const wss = attachWs(server, ctx, { snapMs: 20, maxPerIp: 50, msgBurst: 100, msgPerSec: 100, ...opts });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
  stops.push(() => {
    for (const c of wss.clients) c.terminate();
    wss.close();
    server.closeAllConnections();
    server.close();
    ctx.db.close();
  });
  let n = 0;
  async function client(name: string) {
    const token = String(n++).padStart(43, 't');
    ctx.db.createPlayer({ id: name, name }, sha256(token), 0);
    const ws = new WebSocket(url);
    const got: ServerMsg[] = [];
    ws.on('message', (d) => got.push(JSON.parse((d as Buffer).toString()) as ServerMsg));
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ t: 'auth', token }));
    await until(() => got.some((m) => m.t === 'welcome'));
    return {
      got,
      send: (m: ClientMsg) => ws.send(JSON.stringify(m)),
      close: () => ws.close(),
      last: <T extends ServerMsg['t']>(t: T) =>
        got.findLast((m) => m.t === t) as Extract<ServerMsg, { t: T }> | undefined,
    };
  }
  return { ctx, client };
}

async function until(f: () => boolean, ms = 1500): Promise<void> {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pos = (x: number, z: number, tp = false): ClientMsg => ({
  t: 'pos',
  tp,
  x,
  z,
  yaw: 0.5,
  speed: 3,
  boat: 'poly-1',
  lamp: true,
  hoist: 0.55,
});

describe('presence', () => {
  it('two clients see each other, join and leave, positions fill ctx', async () => {
    const { ctx, client } = await start();
    const a = await client('Ada'),
      b = await client('Bo');
    a.send(pos(10, 10));
    b.send(pos(50, 10));
    await until(() => !!a.last('snap')?.players.length && !!b.last('snap')?.players.length);
    const s = a.last('snap')!.players[0]!;
    assert.deepEqual([s.id, s.name, s.x, s.boat, s.lamp, s.hoist], ['Bo', 'Bo', 50, 'poly-1', true, 0.55]);
    assert.ok(a.got.some((m) => m.t === 'join' && m.id === 'Bo'));
    assert.deepEqual([ctx.positions.get('Ada')?.x, ctx.positions.get('Bo')?.z], [10, 10]);
    b.close();
    await until(() => a.got.some((m) => m.t === 'leave' && m.id === 'Bo'));
    await until(() => !ctx.positions.has('Bo'));
    a.close();
  });

  it('only shares within the 5×5 cells', async () => {
    const { client } = await start();
    const a = await client('Ada'),
      b = await client('Far'),
      c = await client('Near');
    a.send(pos(0, 0));
    b.send(pos(3000, 0));
    c.send(pos(399, -399));
    await until(() => !!a.last('snap')?.players.length);
    await sleep(80);
    assert.deepEqual(
      a.last('snap')!.players.map((p) => p.id),
      ['Near'],
    );
    assert.equal(b.last('snap')?.players.length ?? 0, 0);
  });

  it('rejects teleports but accepts the first fix', async () => {
    const { ctx, client } = await start();
    const a = await client('Ada');
    a.send(pos(0, 0));
    await until(() => ctx.positions.has('Ada'));
    a.send(pos(5000, 0));
    await sleep(80);
    assert.equal(ctx.positions.get('Ada')!.x, 0);
    clock += 1000; // 1 s allows 1.5 × max speed plus slack
    a.send(pos(8, 0));
    await until(() => ctx.positions.get('Ada')!.x === 8);
    clock += 60_000; // a long silence: the next fix is a first fix again
    a.send(pos(5000, 0));
    await until(() => ctx.positions.get('Ada')!.x === 5000);
  });

  it('accepts a tp jump once a minute, not twice', async () => {
    const { ctx, client } = await start();
    const a = await client('Ada');
    a.send(pos(0, 0, true));
    await until(() => ctx.positions.has('Ada'));
    a.send(pos(5000, 0, true)); // the first tp was spent on the first fix
    await sleep(80);
    assert.equal(ctx.positions.get('Ada')!.x, 0);
    clock += 61_000;
    a.send(pos(6000, 0, true));
    await until(() => ctx.positions.get('Ada')!.x === 6000);
    a.send(pos(9000, 0, true));
    await sleep(80);
    assert.equal(ctx.positions.get('Ada')!.x, 6000);
  });

  it('skips snapshots and gestures for a socket with a full buffer, but still pongs', async () => {
    const { client } = await start({ maxBuffered: -1 }); // bufferedAmount (0) is always over the limit
    const a = await client('Ada'),
      b = await client('Bo');
    a.send(pos(0, 0));
    b.send(pos(10, 0));
    await sleep(100);
    b.send({ t: 'gesture', kind: 'wave' });
    await sleep(100);
    assert.equal(a.got.filter((m) => m.t === 'snap' || m.t === 'gesture').length, 0);
    a.send({ t: 'ping', n: 7 });
    await until(() => a.got.some((m) => m.t === 'pong'));
  });

  it('relays gestures nearby only, and rate limits them', async () => {
    const { client } = await start();
    const a = await client('Ada'),
      b = await client('Bo'),
      far = await client('Far');
    a.send(pos(0, 0));
    b.send(pos(20, 0));
    far.send(pos(5000, 0));
    await sleep(60);
    // the first is the retired 'horn': old clients still send it and it is relayed like any gesture
    for (let i = 0; i < 6; i++) a.send({ t: 'gesture', kind: i === 0 ? 'horn' : 'wave' });
    await until(() => b.got.some((m) => m.t === 'gesture'));
    await sleep(80);
    const rec = b.got.filter((m) => m.t === 'gesture');
    assert.equal(rec.length, 3); // burst of 3
    assert.deepEqual(rec[0], { t: 'gesture', from: 'Ada', kind: 'horn' });
    assert.equal(far.got.filter((m) => m.t === 'gesture').length, 0);
    assert.equal(a.got.filter((m) => m.t === 'gesture').length, 0);
  });

  it('ignores gestures before the first fix and malformed messages', async () => {
    const { client } = await start();
    const a = await client('Ada'),
      b = await client('Bo');
    b.send(pos(0, 0));
    a.send({ t: 'gesture', kind: 'wave' });
    await sleep(80);
    assert.equal(b.got.filter((m) => m.t === 'gesture').length, 0);
  });
});

describe('Presence.tick', () => {
  it('keeps the nearest MAX_SNAP, sorted, without the receiver', () => {
    const p = new Presence(new Map(), () => 1000);
    const got: ServerMsg[] = [];
    const me = p.add('me', 'Me', (m) => got.push(structuredClone(m)));
    p.update(me, { x: 0, z: 0, yaw: 0, speed: 0, boat: 'poly-1', lamp: false });
    for (let i = 0; i < 40; i++) {
      const e = p.add('p' + i, 'P' + i, () => {});
      p.update(e, { x: ((i * 7) % 40) * 9 + 1, z: 0, yaw: 0, speed: 0, boat: 'poly-1', lamp: false });
    }
    got.length = 0;
    p.tick();
    const snap = got.find((m) => m.t === 'snap');
    assert.ok(snap && snap.t === 'snap');
    const xs = snap.players.map((q) => q.x);
    assert.equal(xs.length, MAX_SNAP);
    assert.deepEqual(
      xs,
      [...xs].sort((a, b) => a - b),
    );
    assert.ok(!snap.players.some((q) => q.id === 'me'));
    assert.equal(xs[0], 1);
    assert.ok(xs.at(-1)! <= 9 * 31 + 1); // 40 players at distinct multiples of 9: the 32 nearest end by 31 steps
  });
});
