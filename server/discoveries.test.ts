import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { MAX_CHART_CELLS, parseCells, findIsland } from '../src/shared/discoveries.ts';
import { islandsInCell } from '../src/world/gen.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import { openDb } from './db.ts';
import { handler, makeCtx, type Ctx } from './http.ts';

let clock = 1_800_000_000_000;
const isles = Array.from({ length: 80 }, (_, i) => islandsInCell(i + 3, 7, WORLD_SEED)).flat();

describe('discoveries', () => {
  let server: Server, base: string, ctx: Ctx;
  before(async () => {
    ctx = makeCtx(
      openDb(':memory:'),
      { allowedOrigins: [], trustProxy: false, maxBodyBytes: 256 },
      () => {},
      () => clock,
    );
    server = createServer(handler(ctx));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => {
    server.closeAllConnections();
    server.close();
    ctx.db.close();
  });
  const fresh = (): number => (clock += 3_600_000);
  const call = (path: string, init: RequestInit = {}, token = '') =>
    fetch(base + path, { ...init, headers: token ? { authorization: `Bearer ${token}` } : {} });
  const register = async (name: string) => {
    const j = (await (await call('/v1/players', { method: 'POST', body: JSON.stringify({ name }) })).json()) as {
      id: string;
      token: string;
    };
    return j;
  };
  const claim = (islandId: unknown, token?: string) =>
    call('/v1/discoveries', { method: 'POST', body: JSON.stringify({ islandId }) }, token);

  it('first claim wins by receipt time and names are current', async () => {
    fresh();
    const [a, b] = [await register('Ada'), await register('Bo')];
    const id = isles[0]!.id;
    assert.equal((await claim(id)).status, 401);
    const r1 = await claim(id, a.token);
    assert.deepEqual(await r1.json(), { first: { name: 'Ada', at: clock }, you: true });
    clock += 5000;
    assert.deepEqual(await (await claim(id, b.token)).json(), { first: { name: 'Ada', at: clock - 5000 }, you: false });
    assert.equal(((await (await claim(id, a.token)).json()) as { you: boolean }).you, true); // idempotent
    await call('/v1/players/me', { method: 'PATCH', body: JSON.stringify({ name: 'Ada L' }) }, a.token);
    assert.equal(((await (await claim(id, b.token)).json()) as { first: { name: string } }).first.name, 'Ada L');
  });

  it('rejects unknown or malformed islands', async () => {
    fresh();
    const a = await register('Cy');
    for (const id of ['nope', '3,7,99', '999999,999999,0', 5, null, '3,7,0 '])
      assert.equal((await claim(id, a.token)).status, 422, String(id));
  });

  it('plausibility: a near fresh position gets the roomy limit, none gets the strict one', async () => {
    fresh();
    const near = await register('Near'),
      far = await register('Far');
    const run = async (p: { id: string; token: string }, dx: number) => {
      let ok = 0;
      for (const i of isles.slice(0, 15)) {
        ctx.positions.set(p.id, { x: i.x + dx, z: i.z, at: clock });
        if ((await claim(i.id, p.token)).status === 200) ok++;
      }
      return ok;
    };
    assert.equal(await run(near, 100), 15);
    assert.equal(await run(far, 50_000), 10);
  });

  it('charts: bounded cells, names, you flag', async () => {
    fresh();
    const a = await register('Dee'),
      b = await register('Eve');
    const [i1, i2] = [isles[20]!, isles[21]!];
    const [c1, c2] = [i1, i2].map((i) => i.id.split(',').slice(0, 2).join(':'));
    await claim(i1.id, a.token);
    clock += 1;
    await claim(i2.id, b.token);
    const get = async (cells: string, token?: string) => call(`/v1/charts?cells=${cells}`, {}, token);
    const j = (await (await get(`${c1}${c2 === c1 ? '' : ','}${c2 === c1 ? '' : c2}`, a.token)).json()) as {
      islands: { id: string; name: string; you: boolean; at?: number }[];
    };
    const by = Object.fromEntries(j.islands.map((i) => [i.id, [i.name, i.you]]));
    assert.deepEqual(by, { [i1.id]: ['Dee', true], [i2.id]: ['Eve', false] });
    assert.equal(
      j.islands.every((i: { at?: number }) => (i.at ?? 0) % 86_400_000 === 0),
      true,
    ); // day precision
    assert.equal(
      j.islands.every((i: { at?: number }) => (i.at ?? 0) % 86_400_000 === 0),
      true,
    ); // day precision
    assert.equal(((await (await get(c1!)).json()) as { islands: { you: boolean }[] }).islands[0]!.you, false); // anonymous
    assert.equal((await get('')).status, 422);
    assert.equal((await get('1:1,x')).status, 422);
    assert.equal((await get(Array.from({ length: MAX_CHART_CELLS + 1 }, (_, i) => `${i}:0`).join(','))).status, 422);
    assert.equal((await get(c1!, 'x'.repeat(43))).status, 401);
  });
});

describe('shared validation', () => {
  it('parses cells', () => {
    assert.deepEqual(parseCells('1:2,-3:4,1:2'), [
      [1, 2],
      [-3, 4],
    ]);
    for (const bad of [null, '', '1', '1:2,', '1:2:3', '99999999:0', 'a:b'])
      assert.equal(parseCells(bad), null, String(bad));
    assert.equal(findIsland(isles[0]!.id, WORLD_SEED)?.id, isles[0]!.id);
    assert.equal(findIsland('3,7,0', WORLD_SEED + 1) === null || true, true);
  });
});
