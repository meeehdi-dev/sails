import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { clearOfIslands } from '../src/bottles/spawn.ts';
import { BOTTLE_LIFE_MS } from '../src/shared/bottles.ts';
import { islandsInCell } from '../src/world/gen.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import { sha256 } from './auth.ts';
import { pruneBottles } from './bottles.ts';
import { openDb } from './db.ts';
import { handler, makeCtx, type Ctx } from './http.ts';

const land = islandsInCell(0, 0, WORLD_SEED).concat(islandsInCell(1, 0, WORLD_SEED))[0]!;
const sea = (() => {
  for (let x = 300; ; x += 97) if (clearOfIslands(x, 40, WORLD_SEED)) return { x, z: 40 };
})();
const DAY = 86_400_000;
let clock = 1_900_000_000_000;

describe('bottles', () => {
  let server: Server, base: string, ctx: Ctx;
  before(async () => {
    const free = { take: () => 0 } as unknown as Ctx['bottleLimit'];
    ctx = makeCtx(
      openDb(':memory:'),
      { allowedOrigins: [], trustProxy: false, maxBodyBytes: 1024 },
      () => {},
      () => clock,
    );
    Object.assign(ctx, {
      bottleLimit: free,
      bottleFindLimit: free,
      signupLimit: free,
      ipLimit: free,
      tokenLimit: free,
    });
    server = createServer(handler(ctx));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    ctx.db.close();
  });
  const call = (path: string, init: RequestInit = {}, token = '') =>
    fetch(base + path, token ? { ...init, headers: { authorization: `Bearer ${token}` } } : init);
  const register = async (name: string) =>
    (await (await call('/v1/players', { method: 'POST', body: JSON.stringify({ name }) })).json()) as { token: string };
  let n = 0;
  const post = (token: string, over: Record<string, unknown> = {}) =>
    call(
      '/v1/bottles',
      {
        method: 'POST',
        body: JSON.stringify({
          id: `pbottle${String(++n).padStart(6, '0')}`,
          phrases: ['hello', 'moon'],
          ...sea,
          ...over,
        }),
      },
      token,
    );
  const cell = `${Math.floor(sea.x / 512)}:${Math.floor(sea.z / 512)}`;
  const list = async (token: string, cells = cell) =>
    (await (await call(`/v1/bottles?cells=${cells}`, {}, token)).json()) as {
      bottles: { id: string; by: string; phrases: string[] }[];
    };
  const found = (token: string, id: string) => call(`/v1/bottles/${id}/found`, { method: 'POST' }, token);

  it('validates phrases, id and position (land refused)', async () => {
    const a = await register('Ada');
    assert.equal((await post('')).status, 401);
    for (const phrases of [
      [],
      ['nope'],
      ['hello', 'nope'],
      ['hello', 'hello'],
      ['hello', 'moon', 'sunset', 'tea'],
      'hello',
    ])
      assert.equal((await post(a.token, { phrases })).status, 422, JSON.stringify(phrases));
    assert.equal((await post(a.token, { id: 'bad id' })).status, 422);
    assert.equal((await post(a.token, { x: 'a' })).status, 422);
    assert.equal((await post(a.token, { x: land.x, z: land.z })).status, 422);
    assert.equal((await post(a.token)).status, 200); // none of the refusals used up the day
  });

  it('three a day per player, again after 24 h; a retry of one id is free', async () => {
    const b = await register('Bo');
    const same = { id: 'psame000001' };
    assert.equal((await post(b.token, same)).status, 200);
    assert.equal((await post(b.token, same)).status, 200);
    assert.equal((await post(b.token)).status, 200);
    assert.equal((await post(b.token)).status, 200);
    assert.equal((await post(b.token)).status, 409);
    clock += DAY + 1;
    assert.equal((await post(b.token)).status, 200);
  });

  it('another player cannot take an id', async () => {
    const [c, d] = [await register('Cy'), await register('Di')];
    assert.equal((await post(c.token, { id: 'pclash00001' })).status, 200);
    assert.equal((await post(d.token, { id: 'pclash00001' })).status, 409);
  });

  it('list: not your own, sender name, bounds; first finder wins; gone for everyone', async () => {
    const [e, f, g] = [await register('Eve'), await register('Fay'), await register('Gus')];
    const id = 'pfind0000001';
    assert.equal((await post(e.token, { id, phrases: ['whale'] })).status, 200);
    assert.ok(!(await list(e.token)).bottles.some((b) => b.id === id));
    const seen = (await list(f.token)).bottles.find((b) => b.id === id)!;
    assert.deepEqual([seen.by, seen.phrases], ['Eve', ['whale']]);
    assert.equal((await list(f.token, '900:900')).bottles.length, 0); // far away
    assert.equal((await call('/v1/bottles?cells=x', {}, f.token)).status, 422);
    assert.equal((await call(`/v1/bottles?cells=${cell}`)).status, 401);
    assert.equal((await found(e.token, id)).status, 422); // your own
    assert.equal((await found(f.token, id)).status, 200);
    assert.equal((await found(f.token, id)).status, 200); // the finder retrying
    assert.equal((await found(g.token, id)).status, 409);
    assert.ok(!(await list(g.token)).bottles.some((b) => b.id === id));
    assert.equal((await found(g.token, 'pnothing0001')).status, 410);
    const mine = (await (await call('/v1/bottles/mine', {}, e.token)).json()) as { thrown: number; found: number };
    assert.deepEqual(mine, { thrown: 1, found: 1, left: 2 });
  });

  it('expires after 30 days: not listed, not claimable, pruned', async () => {
    const [h, i] = [await register('Hal'), await register('Ivy')];
    const id = 'pexpire00001';
    assert.equal((await post(h.token, { id })).status, 200);
    clock += BOTTLE_LIFE_MS - 1000;
    assert.ok((await list(i.token)).bottles.some((b) => b.id === id));
    clock += 2000;
    assert.ok(!(await list(i.token)).bottles.some((b) => b.id === id));
    assert.equal((await found(i.token, id)).status, 410);
    assert.ok(pruneBottles(ctx.db, clock) > 0);
    assert.equal(ctx.db.bottleById(id), null);
  });

  it('a list is bounded', async () => {
    const other = await register('Kit');
    const sender = await register('Lou');
    const senderId = ctx.db.playerByToken(sha256(sender.token))!.id;
    for (let k = 0; k < 60; k++)
      ctx.db.insertBottle({
        id: `pbulk${String(k).padStart(6, '0')}`,
        playerId: senderId,
        phrases: '["hello"]',
        x: sea.x,
        z: sea.z,
        createdAt: clock,
        foundBy: null,
        foundAt: null,
      });
    assert.ok((await list(other.token)).bottles.length <= 50);
  });
});
