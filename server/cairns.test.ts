import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { CAIRN_DETAIL_MAX, TWICE_ERROR, type CairnRes } from '../src/shared/cairns.ts';
import { dockTip } from '../src/requests/dock.ts';
import { islandsInCell } from '../src/world/gen.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import { openDb } from './db.ts';
import { handler, makeCtx, type Ctx } from './http.ts';

const isles = Array.from({ length: 200 }, (_, i) => islandsInCell(i, 3, WORLD_SEED)).flat();
const city = isles.find((i) => i.city && dockTip(i.id, WORLD_SEED, null))!;
const DAY = 86_400_000;
let clock = 1_800_000_000_000 + 5 * 3_600_000;

describe('cairns', () => {
  let server: Server, base: string, ctx: Ctx;
  before(async () => {
    ctx = makeCtx(
      openDb(':memory:'),
      { allowedOrigins: [], trustProxy: false, maxBodyBytes: 1024 },
      () => {},
      () => clock,
    );
    const free = { take: () => 0 } as unknown as Ctx['cairnLimit'];
    Object.assign(ctx, { signupLimit: free, ipLimit: free, tokenLimit: free });
    server = createServer(handler(ctx)).listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => {
    ctx.db.close();
    server.closeAllConnections();
    server.close();
  });
  const call = (path: string, init: RequestInit = {}, token = '') =>
    fetch(base + path, { ...init, headers: token ? { authorization: `Bearer ${token}` } : {} });
  const register = async (name: string) => {
    const res = await fetch(`${base}/v1/players`, { method: 'POST', body: JSON.stringify({ name }) });
    return (await res.json()) as { id: string; token: string };
  };
  const put = (token: string, id: string, cairn = city.id) =>
    call(`/v1/cairns/${cairn}/stones`, { method: 'POST', body: JSON.stringify({ id }) }, token);
  const get = async (token = '', cairn = city.id) =>
    (await call(`/v1/cairns/${cairn}`, {}, token)).json() as Promise<CairnRes>;

  it('orders stones, names them, rounds the day, flags yours', async () => {
    const [a, b] = [await register('Ada'), await register('Bo')];
    assert.deepEqual(await get(), { total: 0, stones: [] });
    const r1 = (await (await put(a.token, 'stoneA0001')).json()) as { seq: number };
    const r2 = (await (await put(b.token, 'stoneB0001')).json()) as { seq: number };
    assert.ok(r2.seq > r1.seq);
    const res = await get(a.token);
    assert.equal(res.total, 2);
    assert.deepEqual(
      res.stones.map((s) => [s.id, s.by, s.you, s.at % DAY]),
      [
        ['stoneA0001', 'Ada', true, 0],
        ['stoneB0001', 'Bo', false, 0],
      ],
    );
    await call('/v1/players/me', { method: 'PATCH', body: JSON.stringify({ name: 'Ada B' }) }, a.token);
    assert.equal((await get()).stones[0]!.by, 'Ada B'); // current name
  });

  it('no two in a row by one player, on any cairn', async () => {
    const [c, d] = [await register('Cy'), await register('Di')];
    const other = isles.find((i) => i.city && i.id !== city.id && dockTip(i.id, WORLD_SEED, null))!;
    assert.equal((await put(c.token, 'cy000000001', other.id)).status, 200);
    const twice = await put(c.token, 'cy000000002', other.id);
    assert.equal(twice.status, 409);
    assert.equal(((await twice.json()) as { error: string }).error, TWICE_ERROR); // the client keys its message on this
    assert.equal((await put(c.token, 'cy000000003', city.id)).status, 200); // a different cairn is fine
    assert.equal((await put(d.token, 'di000000001', other.id)).status, 200);
    assert.equal((await put(c.token, 'cy000000004', other.id)).status, 200); // someone else went between
    assert.equal(ctx.db.cairnStoneById('cy000000002'), null);
  });

  it('is idempotent on the stone id; another player cannot take it', async () => {
    const [e, f] = [await register('Ed'), await register('Fay')];
    const first = await (await put(e.token, 'idem0000001')).json();
    assert.deepEqual(await (await put(e.token, 'idem0000001')).json(), first); // a retry is not "twice in a row"
    assert.equal((await put(f.token, 'idem0000001')).status, 409);
    const n = (await get()).total;
    await put(e.token, 'idem0000001');
    assert.equal((await get()).total, n);
  });

  it('validates ids, cairn and auth', async () => {
    const g = await register('Gus');
    assert.equal((await put(g.token, 'short')).status, 422);
    assert.equal((await put(g.token, 'has space id')).status, 422);
    assert.equal((await put(g.token, 'valid000001', 'nope')).status, 422);
    const plain = isles.find((i) => !i.city)!;
    assert.equal((await put(g.token, 'valid000001', plain.id)).status, 422);
    assert.equal((await put('', 'valid000001')).status, 401);
    assert.equal((await call('/v1/cairns/nope')).status, 404);
    assert.equal((await call('/v1/cairns/%E0%A4%A')).status, 404); // a bad escape is a 404, not a 500
    assert.equal((await put(g.token, 'valid000001')).status, 200); // none of the refusals stuck
  });

  it('rate limits a player (refused posts count too)', async () => {
    const h = await register('Hal');
    for (let i = 0; i < 5; i++) assert.equal((await put(h.token, 'bad')).status, 422);
    const r = await put(h.token, 'valid000002');
    assert.equal(r.status, 429);
    assert.ok(Number(r.headers.get('retry-after')) > 0);
  });

  it('bounds the read: the newest N are named, the total is exact', async () => {
    const cairn = isles.filter((i) => i.city && i.id !== city.id && dockTip(i.id, WORLD_SEED, null))[1]!.id;
    const [x, y] = [await register('Xi'), await register('Yo')];
    const n = CAIRN_DETAIL_MAX + 40;
    for (let i = 0; i < n; i++)
      ctx.db.insertCairnStone(cairn, `bulk${String(i).padStart(6, '0')}`, i % 2 ? y.id : x.id, clock);
    const res = await get('', cairn);
    assert.equal(res.total, n);
    assert.equal(res.stones.length, CAIRN_DETAIL_MAX);
    assert.equal(res.stones.at(-1)!.id, `bulk${String(n - 1).padStart(6, '0')}`); // newest last
    assert.equal(res.stones[0]!.id, `bulk${String(40).padStart(6, '0')}`);
  });
});
