import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Client, ClientResult } from './client.ts';
import { createClockFeed } from './clocksync.ts';
import { createOnline, type NetStatus } from './online.ts';
import type { GameSocket } from './socket.ts';
import type { Profile } from '../profile.ts';

const noSocket = {
  state: 'closed',
  connect() {},
  close() {},
  subscribe: () => () => {},
  send: () => false,
} as unknown as GameSocket;
const noOutbox = {
  enqueue() {},
  onEnqueue() {},
  reload() {},
  setHandler() {},
  entries: () => [],
  drain: async () => {},
};
const TOKEN = (c: string): string => c.repeat(43);
const CODE = 'K7QMD-2XHVA-PN4TC-8RWJB';
const ok = (data: unknown, status = 200): ClientResult => ({ ok: true, status, data });
const fail = (status: number): ClientResult => ({ ok: false, status, error: '', retryAfterMs: null });

type Handler = (
  body: Record<string, unknown> | undefined,
  token: string | null | undefined,
) => ClientResult | Promise<ClientResult>;
function setup(routes: Record<string, Handler>, profile: Partial<Profile> = {}) {
  const calls: string[] = [];
  const client: Client = {
    async request(method, path, o) {
      calls.push(`${method} ${path}`);
      if (path === '/v1/time') return ok({ now: Date.now() + 1000 });
      const h = routes[`${method} ${path}`];
      return h ? h(o?.body as Record<string, unknown> | undefined, o?.token) : fail(404);
    },
  };
  const p: Profile = { name: 'Ada', playerId: null, token: null, recovery: null, ...profile };
  const saved: Profile[] = [];
  let connects = 0;
  const socket = { ...noSocket, connect: () => connects++ } as unknown as GameSocket;
  const statuses: NetStatus[] = [];
  let registered = 0;
  const o = createOnline({
    config: { http: '', ws: '' },
    profile: p,
    saveProfile: (x) => saved.push({ ...x }),
    clock: createClockFeed(null),
    outbox: noOutbox,
    onStatus: (s) => statuses.push(s),
    onRegistered: () => registered++,
    client,
    socket,
    log: () => {},
    autoStart: false,
  });
  return { o, p, calls, saved, statuses, connects: () => connects, registered: () => registered };
}
const player = (id: string, name: string, extra: object = {}) => ({ id, name, ...extra });

test('first contact registers with the profile name and stores token, id and recovery', async () => {
  const t = setup({
    'POST /v1/players': (b) => ok(player('p1', String(b?.name), { token: TOKEN('a'), recovery: CODE }), 201),
  });
  await t.o.sync();
  assert.deepEqual([t.p.playerId, t.p.token, t.p.recovery], ['p1', TOKEN('a'), CODE]);
  assert.equal(t.registered(), 1);
  assert.equal(t.connects(), 1);
  assert.equal(t.calls.filter((c) => c === 'PATCH /v1/players/me').length, 0);
  t.o.stop();
});

test('no name yet: nothing is registered', async () => {
  const t = setup({}, { name: null });
  await t.o.sync();
  assert.equal(t.calls.includes('POST /v1/players'), false);
  t.o.stop();
});

test('a changed name is PATCHed with the token', async () => {
  const t = setup(
    {
      'PATCH /v1/players/me': (b, token) => (token === TOKEN('a') ? ok(player('p1', String(b?.name))) : fail(401)),
    },
    { playerId: 'p1', token: TOKEN('a'), recovery: CODE, name: 'Bea' },
  );
  await t.o.sync();
  assert.equal(t.calls.filter((c) => c === 'PATCH /v1/players/me').length, 1);
  await t.o.sync(); // now in sync: no second PATCH
  assert.equal(t.calls.filter((c) => c === 'PATCH /v1/players/me').length, 1);
  t.o.stop();
});

test('401 with a stored recovery code recovers, never re-registers, and keeps the code', async () => {
  const t = setup(
    {
      'PATCH /v1/players/me': (b, token) => (token === TOKEN('b') ? ok(player('p1', String(b?.name))) : fail(401)),
      'POST /v1/players/recover': (b) =>
        b?.code === CODE ? ok(player('p1', 'Ada', { token: TOKEN('b') })) : fail(404),
      'POST /v1/players': () => assert.fail('must not register a new player'),
    },
    { playerId: 'p1', token: TOKEN('a'), recovery: CODE },
  );
  await t.o.sync();
  assert.equal(t.p.token, TOKEN('b'));
  assert.equal(t.p.recovery, CODE);
  assert.equal(t.p.playerId, 'p1');
  assert.ok(t.saved.every((s) => s.recovery === CODE));
  t.o.stop();
});

test('an unknown recovery code (404) falls back to registering', async () => {
  const t = setup(
    {
      'POST /v1/players/recover': () => fail(404),
      'POST /v1/players': () =>
        ok(player('p2', 'Ada', { token: TOKEN('c'), recovery: 'AAAAA-BBBBB-CCCCC-DDDDD' }), 201),
    },
    { playerId: 'p1', token: null, recovery: CODE },
  );
  await t.o.sync();
  assert.equal(t.p.playerId, 'p2');
  t.o.stop();
});

test('a transient recover failure keeps the code and goes offline', async () => {
  const t = setup({ 'POST /v1/players/recover': () => fail(503) }, { token: null, recovery: CODE });
  await t.o.sync();
  assert.equal(t.p.recovery, CODE);
  assert.equal(t.o.status, 'offline');
  t.o.stop();
});

test('recover during an in-flight register waits for it and wins', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const t = setup({
    'POST /v1/players': async () => {
      await gate;
      return ok(player('new', 'Ada', { token: TOKEN('a'), recovery: 'AAAAA-BBBBB-CCCCC-DDDDD' }), 201);
    },
    'POST /v1/players/recover': () => ok(player('old', 'Old Salt', { token: TOKEN('r') })),
  });
  const sync = t.o.sync();
  await new Promise((r) => setTimeout(r, 5));
  const rec = t.o.recover(CODE.toLowerCase());
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(t.calls.includes('POST /v1/players/recover'), false); // still waiting for the register
  release();
  assert.deepEqual(await rec, { ok: true, name: 'Old Salt' });
  await sync;
  assert.deepEqual([t.p.playerId, t.p.token, t.p.recovery, t.p.name], ['old', TOKEN('r'), CODE, 'Old Salt']);
  t.o.stop();
});

test('recover rejects malformed codes without a request; reports unknown codes', async () => {
  const t = setup({ 'POST /v1/players/recover': () => fail(404) });
  assert.deepEqual(await t.o.recover('nope'), { ok: false, error: 'That is not a recovery code.' });
  assert.equal(t.calls.length, 0);
  assert.deepEqual(await t.o.recover(CODE), { ok: false, error: 'Unknown recovery code.' });
  t.o.stop();
});

test('another tab registered first: the stored profile is used, no second registration', async () => {
  const stored: Profile = { name: 'Ada', playerId: 'p9', token: TOKEN('z'), recovery: CODE };
  const calls: string[] = [];
  const client: Client = {
    async request(_m, path) {
      calls.push(path);
      return path === '/v1/time' ? ok({ now: Date.now() }) : ok(player('p9', 'Ada'));
    },
  };
  const p: Profile = { name: 'Ada', playerId: null, token: null, recovery: null };
  const o = createOnline({
    config: { http: '', ws: '' },
    profile: p,
    saveProfile() {},
    readProfile: () => ({ ...stored }),
    clock: createClockFeed(null),
    outbox: noOutbox,
    onStatus() {},
    client,
    socket: noSocket,
    log: () => {},
    autoStart: false,
  });
  await o.sync();
  assert.equal(calls.includes('/v1/players'), false);
  assert.equal(p.token, TOKEN('z'));
  o.stop();
});

test('status: offline when unreachable, connecting while the socket is not open', async () => {
  const t = setup({});
  t.p.name = null;
  await t.o.sync();
  assert.equal(t.o.status, 'online'); // no token yet: nothing to wait on
  const down = createOnline({
    config: { http: '', ws: '' },
    profile: { name: null, playerId: null, token: null, recovery: null },
    saveProfile() {},
    clock: createClockFeed(null),
    outbox: noOutbox,
    onStatus() {},
    client: { request: async () => fail(0) },
    socket: noSocket,
    log: () => {},
    autoStart: false,
  });
  await down.sync();
  assert.equal(down.status, 'offline');
  down.stop();
  t.o.stop();
});
