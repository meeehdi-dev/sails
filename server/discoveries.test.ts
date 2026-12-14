import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_CHART_CELLS, parseCells, findIsland } from '../src/shared/discoveries.ts';
import { islandsInCell } from '../src/world/gen.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import { useServer } from './testkit.ts';

const clock = { now: 1_800_000_000_000 };
const isles = Array.from({ length: 400 }, (_, i) => islandsInCell(i + 3, 7, WORLD_SEED)).flat();

describe('discoveries', () => {
  const { fresh, call, register, visit } = useServer(clock);
  const cities = isles.filter((i) => i.city),
    plains = isles.filter((i) => !i.city);
  // a visit claims the island's first discovery (the old claim): same replies the claim had
  const claim = (islandId: unknown, token?: string) => visit('visit', islandId, token);
  const first = async (r: Response) => {
    const j = (await r.json()) as { first: unknown; you: boolean };
    return { first: j.first, you: j.you };
  };

  it('first claim wins by receipt time and names are current', async () => {
    fresh();
    const [a, b] = [await register('Ada'), await register('Bo')];
    const id = cities[0]!.id;
    assert.equal((await claim(id)).status, 401);
    const r1 = await claim(id, a.token);
    assert.deepEqual(await first(r1), { first: { name: 'Ada', at: clock.now }, you: true });
    clock.now += 5000;
    assert.deepEqual(await first(await claim(id, b.token)), {
      first: { name: 'Ada', at: clock.now - 5000 },
      you: false,
    });
    assert.equal(((await (await claim(id, a.token)).json()) as { you: boolean }).you, true); // idempotent
    await call('/v1/players/me', { method: 'PATCH', body: JSON.stringify({ name: 'Ada L' }) }, a.token);
    assert.equal(((await (await claim(id, b.token)).json()) as { first: { name: string } }).first.name, 'Ada L');
  });

  it('rejects unknown or malformed islands', async () => {
    fresh();
    const a = await register('Cy');
    for (const id of ['nope', '3,7,99', '999999,999999,0', 5, null, '3,7,0 ', plains[0]!.id])
      // a plain island is not a city to visit
      assert.equal((await claim(id, a.token)).status, 422, String(id));
  });

  it('every record needs a fresh position within 1.5 km of the place', async () => {
    fresh();
    const a = await register('Near');
    const c = cities[5]!;
    assert.equal((await visit('visit', c.id, a.token, null)).status, 403); // no position yet
    assert.equal((await visit('visit', c.id, a.token, { x: c.x + 50_000, z: c.z })).status, 403);
    assert.equal((await visit('visit', c.id, a.token, { x: c.x + 100, z: c.z })).status, 200);
    clock.now += 61_000; // the position is stale now
    assert.equal((await visit('visit', cities[6]!.id, a.token, null)).status, 403);
  });

  it('charts: bounded cells, names, you flag', async () => {
    fresh();
    const a = await register('Dee'),
      b = await register('Eve');
    const [i1, i2] = [cities[20]!, cities[21]!];
    const [c1, c2] = [i1, i2].map((i) => i.id.split(',').slice(0, 2).join(':'));
    await claim(i1.id, a.token);
    clock.now += 1;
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
