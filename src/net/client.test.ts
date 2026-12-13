import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backoffDelay, createClient, serverConfig } from './client.ts';

const loc = { protocol: 'http:', host: 'localhost:5173' };
const res = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers });

test('serverConfig: offline switch, same-origin dev, explicit url, bad url', () => {
  assert.equal(serverConfig({ DEV: true }, '?offline', loc), null);
  assert.deepEqual(serverConfig({ DEV: true }, '', loc), { http: '', ws: 'ws://localhost:5173/ws' });
  assert.deepEqual(serverConfig({ VITE_SERVER_URL: '' }, '', { protocol: 'https:', host: 'x.io' }), {
    http: '',
    ws: 'wss://x.io/ws',
  });
  assert.equal(serverConfig({}, '', loc), null); // production build without a server
  assert.deepEqual(serverConfig({ VITE_SERVER_URL: 'https://api.x.io/' }, '', loc), {
    http: 'https://api.x.io',
    ws: 'wss://api.x.io/ws',
  });
  assert.equal(serverConfig({ VITE_SERVER_URL: 'ftp://x' }, '', loc), null);
  assert.equal(serverConfig({ VITE_SERVER_URL: 'nonsense' }, '', loc), null);
});

test('backoff grows, is capped, and jitter stays in [d/2, d]', () => {
  assert.equal(backoffDelay(0, 500, 8000, 0), 250);
  assert.equal(backoffDelay(0, 500, 8000, 1), 500);
  assert.equal(backoffDelay(2, 500, 8000, 1), 2000);
  assert.equal(backoffDelay(20, 500, 8000, 1), 8000);
  assert.equal(backoffDelay(20, 500, 8000, 0), 4000);
});

test('GET retries network errors and 5xx with backoff, then succeeds', async () => {
  const calls: string[] = [];
  const sleeps: number[] = [];
  const replies = [
    () => Promise.reject(new TypeError('down')),
    () => Promise.resolve(res(503, { error: 'busy' })),
    () => Promise.resolve(res(200, { now: 5 })),
  ];
  const c = createClient({
    config: { http: 'http://s', ws: '' },
    fetch: ((url: string) => (calls.push(url), replies.shift()!())) as unknown as typeof fetch,
    sleep: async (ms) => void sleeps.push(ms),
    random: () => 1,
  });
  const r = await c.request('GET', '/v1/time');
  assert.deepEqual(r, { ok: true, status: 200, data: { now: 5 } });
  assert.deepEqual(calls, ['http://s/v1/time', 'http://s/v1/time', 'http://s/v1/time']);
  assert.deepEqual(sleeps, [500, 1000]);
});

test('POST is not retried by default; 4xx never is; errors are sanitized', async () => {
  let n = 0;
  const c = createClient({
    config: { http: '', ws: '' },
    fetch: (async () => (n++, res(422, { error: 'x'.repeat(500) }))) as unknown as typeof fetch,
    sleep: async () => {},
  });
  const r = await c.request('POST', '/v1/players', { body: { name: 'Ada' }, retries: 3 });
  assert.equal(n, 1);
  assert.ok(!r.ok && r.status === 422 && r.error.length === 120);
  const c2 = createClient({
    config: { http: '', ws: '' },
    fetch: (async () => (n++, Promise.reject(new Error('x')))) as unknown as typeof fetch,
    sleep: async () => {},
  });
  n = 0;
  await c2.request('POST', '/v1/players');
  assert.equal(n, 1);
});

test('429 honours Retry-After', async () => {
  const sleeps: number[] = [];
  const replies = [res(429, { error: 'slow' }, { 'retry-after': '3' }), res(200, {})];
  const c = createClient({
    config: { http: '', ws: '' },
    fetch: (async () => replies.shift()!) as unknown as typeof fetch,
    sleep: async (ms) => void sleeps.push(ms),
  });
  const r = await c.request('GET', '/v1/time');
  assert.ok(r.ok);
  assert.deepEqual(sleeps, [3000]);
});

test('timeout aborts the request', async () => {
  const c = createClient({
    config: { http: '', ws: '' },
    timeoutMs: 10,
    fetch: ((_u: string, init: RequestInit) =>
      new Promise((_r, rej) =>
        init.signal!.addEventListener('abort', () => rej(new Error('aborted'))),
      )) as unknown as typeof fetch,
    sleep: async () => {},
  });
  const r = await c.request('GET', '/v1/time', { retries: 0 });
  assert.ok(!r.ok && r.error === 'timeout' && r.status === 0);
});

test('sends the bearer token and JSON body', async () => {
  let seen: RequestInit | undefined;
  const c = createClient({
    config: { http: '', ws: '' },
    fetch: (async (_u: string, init: RequestInit) => ((seen = init), res(200, {}))) as unknown as typeof fetch,
  });
  await c.request('PATCH', '/v1/players/me', { token: 'T', body: { name: 'Ada' } });
  assert.equal((seen!.headers as Record<string, string>).authorization, 'Bearer T');
  assert.equal(seen!.body, '{"name":"Ada"}');
});
