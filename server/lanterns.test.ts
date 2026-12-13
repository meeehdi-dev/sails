import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { DAY_REAL_S, WORLD_EPOCH_MS } from '../src/world/clock.ts';
import { nightOf } from '../src/lanterns/drift.ts';
import { dockTip } from '../src/requests/dock.ts';
import { islandsInCell } from '../src/world/gen.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import { LANTERN_LIFE_MS } from '../src/shared/lanterns.ts';
import { openDb } from './db.ts';
import { handler, makeCtx, type Ctx } from './http.ts';
import { nightAt, pruneOld } from './lanterns.ts';

const city = Array.from({ length: 200 }, (_, i) => islandsInCell(i, 3, WORLD_SEED))
  .flat()
  .find((i) => i.city && dockTip(i.id, WORLD_SEED, null))!;
const tip = dockTip(city.id, WORLD_SEED, null)!;
// world day `d` at in-game hour `h` as wall-clock ms
const at = (d: number, h: number): number => WORLD_EPOCH_MS + (d + h / 24) * DAY_REAL_S * 1000;
const D = 20000;
let clock = at(D, 22);

describe('lanterns', () => {
  let server: Server, base: string, ctx: Ctx;
  before(async () => {
    const free = { take: () => 0 } as unknown as Ctx['lanternLimit'];
    const log = (): void => {};
    ctx = {
      ...makeCtx(openDb(':memory:'), { allowedOrigins: [], trustProxy: false, maxBodyBytes: 1024 }, log, () => clock),
    };
    Object.assign(ctx, { lanternLimit: free, signupLimit: free, ipLimit: free, tokenLimit: free });
    server = createServer(handler(ctx));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  });
  after(() => {
    server.closeAllConnections();
    server.close();
    ctx.db.close();
  });
  const call = (path: string, init: RequestInit = {}, token = '') =>
    fetch(base + path, { ...init, ...(token && { headers: { authorization: `Bearer ${token}` } }) });
  const register = async (name: string) => {
    const r = await call('/v1/players', { method: 'POST', body: JSON.stringify({ name }) });
    return (await r.json()) as { token: string };
  };
  let n = 0;
  const post = (token: string, over: Record<string, unknown> = {}) =>
    call(
      '/v1/lanterns',
      {
        method: 'POST',
        body: JSON.stringify({
          id: `lan${++n}abcdef`,
          cityId: city.id,
          x: tip.x + 3,
          z: tip.z,
          heading: 1,
          night: nightOf((clock - WORLD_EPOCH_MS) / 1000),
          ...over,
        }),
      },
      token,
    );
  const list = async (cells: string, token = '') =>
    (await (await call(`/v1/lanterns?cells=${cells}`, {}, token)).json()) as {
      lanterns: { id: string; by: string; you: boolean; releasedAt: number }[];
    };
  const cellOf = `${Math.floor(tip.x / 512)}:${Math.floor(tip.z / 512)}`;

  it('night rule: day is refused, night accepted with server time and seed', async () => {
    const a = await register('Ada');
    clock = at(D, 12);
    assert.equal((await post(a.token)).status, 422);
    assert.equal(nightAt(at(D, 12)), null);
    clock = at(D, 22);
    const r = await post(a.token);
    assert.equal(r.status, 200);
    const j = (await r.json()) as { releasedAt: number; seed: number };
    assert.equal(j.releasedAt, clock);
    assert.ok(Number.isInteger(j.seed));
    assert.equal((await post('')).status, 401);
  });

  it('once per in-game night, again the next night; one night spans midnight', async () => {
    const b = await register('Bo');
    clock = at(D + 1, 23);
    assert.equal((await post(b.token)).status, 200);
    clock = at(D + 2, 2); // same night (after midnight)
    assert.equal((await post(b.token)).status, 409);
    clock = at(D + 2, 21);
    assert.equal((await post(b.token)).status, 200);
  });

  it('retrying the same id is idempotent; another player cannot take it', async () => {
    const [c, d] = [await register('Cy'), await register('Di')];
    clock = at(D + 5, 22);
    const body = {
      id: 'sameid1234',
      cityId: city.id,
      x: tip.x,
      z: tip.z,
      heading: 0,
      night: nightOf((clock - WORLD_EPOCH_MS) / 1000),
    };
    const send = (t: string) => call('/v1/lanterns', { method: 'POST', body: JSON.stringify(body) }, t);
    const first = await (await send(c.token)).json();
    assert.deepEqual(await (await send(c.token)).json(), first);
    assert.equal((await send(d.token)).status, 409);
  });

  it('refuses a post whose night differs from the receipt night', async () => {
    const g = await register('Gus');
    clock = at(D + 12, 22);
    const wrong = nightOf((clock - WORLD_EPOCH_MS) / 1000) - 1;
    assert.equal((await post(g.token, { night: wrong })).status, 422);
    assert.equal((await post(g.token, { night: undefined })).status, 422);
    assert.equal((await post(g.token)).status, 200);
  });

  it('validates dock, distance and id', async () => {
    const e = await register('Ed');
    clock = at(D + 8, 22);
    assert.equal((await post(e.token, { cityId: 'nope' })).status, 422);
    assert.equal((await post(e.token, { cityId: '999999,999999,0' })).status, 422);
    assert.equal((await post(e.token, { x: tip.x + 500 })).status, 422);
    assert.equal((await post(e.token, { x: 'a' })).status, 422);
    assert.equal((await post(e.token, { id: 'BAD ID!' })).status, 422);
    assert.equal((await post(e.token, { id: 'x' })).status, 422);
    assert.equal((await post(e.token)).status, 200); // none of the refusals used up the night
  });

  it('query: names, own flag, area bound and expiry', async () => {
    const f = await register('Fay');
    clock = at(D + 10, 22);
    assert.equal((await post(f.token)).status, 200);
    const mine = await list(cellOf, f.token);

    assert.ok(mine.lanterns.some((l) => l.by === 'Fay' && l.you && l.releasedAt === clock));
    assert.ok((await list(cellOf)).lanterns.every((l) => !l.you));
    await call('/v1/players/me', { method: 'PATCH', body: JSON.stringify({ name: 'Fay B' }) }, f.token);
    assert.ok((await list(cellOf)).lanterns.some((l) => l.by === 'Fay B'));
    // far away (beyond the drift pad) sees nothing; bad cells are refused
    assert.equal((await list('900:900')).lanterns.length, 0);
    assert.equal((await call('/v1/lanterns?cells=x')).status, 422);
    // expiry
    clock = at(D + 12, 23) + LANTERN_LIFE_MS + 1000; // past every lantern above
    assert.equal((await list(cellOf)).lanterns.length, 0);
    assert.ok(pruneOld(ctx.db, clock) > 0);
    assert.equal(ctx.db.lanternById('nothing'), null);
  });
});
