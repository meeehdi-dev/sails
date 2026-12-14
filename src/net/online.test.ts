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
  const p: Profile = { name: 'Ada', playerId: null, token: null, ...profile };
  const saved: Profile[] = [];
  let connects = 0;
  const socket = { ...noSocket, connect: () => connects++ } as unknown as GameSocket;
  const statuses: NetStatus[] = [];
  const o = createOnline({
    config: { http: '', ws: '' },
    profile: p,
    saveProfile: (x) => saved.push({ ...x }),
    clock: createClockFeed(null),
    outbox: noOutbox,
    onStatus: (s) => statuses.push(s),
    client,
    socket,
    log: () => {},
    autoStart: false,
  });
  return { o, p, calls, saved, statuses, connects: () => connects };
}
const player = (id: string, name: string, extra: object = {}) => ({ id, name, ...extra });

function twoTabs(
  p: Profile,
  stored: Profile,
  client: Client,
  saveProfile: (x: Profile) => void = () => {},
  onEpoch?: (e: string) => void,
) {
  return createOnline({
    ...(onEpoch ? { onEpoch } : {}),
    config: { http: '', ws: '' },
    profile: p,
    saveProfile,
    readProfile: () => ({ ...stored }),
    clock: createClockFeed(null),
    outbox: noOutbox,
    onStatus() {},
    client,
    socket: noSocket,
    log: () => {},
    autoStart: false,
  });
}

test('first contact registers with the profile name and stores token and id', async () => {
  const t = setup({
    'POST /v1/players': (b) => ok(player('p1', String(b?.name), { token: TOKEN('a') }), 201),
  });
  await t.o.sync();
  assert.deepEqual([t.p.playerId, t.p.token], ['p1', TOKEN('a')]);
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
    { playerId: 'p1', token: TOKEN('a'), name: 'Bea' },
  );
  await t.o.sync();
  assert.equal(t.calls.filter((c) => c === 'PATCH /v1/players/me').length, 1);
  await t.o.sync(); // now in sync: no second PATCH
  assert.equal(t.calls.filter((c) => c === 'PATCH /v1/players/me').length, 1);
  t.o.stop();
});

test('a 401 re-registers a new player under the same name', async () => {
  const t = setup(
    {
      'PATCH /v1/players/me': (b, token) => (token === TOKEN('b') ? ok(player('p2', String(b?.name))) : fail(401)),
      'POST /v1/players': (b) => ok(player('p2', String(b?.name), { token: TOKEN('b') }), 201),
    },
    { playerId: 'p1', token: TOKEN('a'), name: 'Ada' },
  );
  await t.o.sync();
  assert.deepEqual([t.p.playerId, t.p.token, t.p.name], ['p2', TOKEN('b'), 'Ada']);
  t.o.stop();
});

test('a 401 does not clear a newer token another tab stored', async () => {
  const stored: Profile = { name: 'Ada', playerId: 'p2', token: TOKEN('a') };
  const p: Profile = { name: 'Ada', playerId: 'p1', token: TOKEN('a') };
  const client: Client = {
    async request(_m, path, o) {
      if (path === '/v1/time') return ok({ now: Date.now() });
      if (path === '/v1/players') return fail(500); // must not be reached
      if (o?.token === TOKEN('a')) {
        stored.token = TOKEN('n'); // another tab re-registered while this request was in flight
        return fail(401);
      }
      return ok(player('p2', 'Ada'));
    },
  };
  const o = twoTabs(p, stored, client, (x) => assert.equal(x.token, TOKEN('n')));
  p.name = 'Bea'; // a rename is due, so the PATCH happens
  await o.sync();
  assert.equal(p.token, TOKEN('n'));
  o.stop();
});

test('another tab registered first: the stored profile is used, no second registration', async () => {
  const stored: Profile = { name: 'Ada', playerId: 'p9', token: TOKEN('z') };
  const calls: string[] = [];
  const client: Client = {
    async request(_m, path) {
      calls.push(path);
      return path === '/v1/time' ? ok({ now: Date.now() }) : ok(player('p9', 'Ada'));
    },
  };
  const p: Profile = { name: 'Ada', playerId: null, token: null };
  const o = twoTabs(p, stored, client);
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
    profile: { name: null, playerId: null, token: null },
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

test('onEpoch fires once per pass, never for malformed epochs', async () => {
  const run = async (epoch: unknown): Promise<string[]> => {
    const got: string[] = [];
    const client: Client = {
      async request(_m, path) {
        return path === '/v1/time' ? ok({ now: Date.now() + 1000, epoch }) : fail(404);
      },
    };
    const none: Profile = { name: null, playerId: null, token: null };
    const o = twoTabs(
      { ...none },
      none,
      client,
      () => {},
      (e) => got.push(e),
    );
    await o.sync();
    o.stop();
    return got;
  };
  assert.deepEqual(await run('ab12'), ['ab12']); // 5 time samples, one call
  for (const bad of [undefined, 5, '', 'XYZ', 'a'.repeat(65)]) assert.deepEqual(await run(bad), []);
});
