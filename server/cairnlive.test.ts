import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { parseServerMsg, type ServerMsg } from '../src/shared/protocol.ts';
import { dockTip } from '../src/world/dock.ts';
import { islandsInCell } from '../src/world/gen.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import { useServer } from './testkit.ts';

const clock = { now: 1_800_000_000_000 };
const city = Array.from({ length: 200 }, (_, i) => islandsInCell(i, 3, WORLD_SEED))
  .flat()
  .find((i) => i.city && dockTip(i.id, WORLD_SEED, null))!;
const tip = dockTip(city.id, WORLD_SEED, null)!;

describe('live cairn stones', () => {
  const { kit, fresh, call, register } = useServer(clock);
  const open = async (token: string) => {
    const ws = new WebSocket(kit().url),
      got: ServerMsg[] = [];
    ws.on('message', (d) => void got.push(parseServerMsg(Buffer.from(d as Buffer).toString())!));
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ t: 'auth', token }));
    while (!got.some((m) => m?.t === 'welcome')) await new Promise((r) => setTimeout(r, 5));
    return { ws, got };
  };
  const put = (token: string, id: string) =>
    call(`/v1/cairns/${city.id}/stones`, { method: 'POST', body: JSON.stringify({ id }) }, token);
  const at = (id: string, x: number, z: number, age = 0): void =>
    void kit().ctx.positions.set(id, { x, z, at: clock.now - age });

  it('pushes a new stone to nearby players only (not the placer, not far or stale ones, not a retry)', async () => {
    fresh();
    const [a, b, c, d, e] = [
      await register('Ada'),
      await register('Bo'),
      await register('Cy'),
      await register('Di'),
      await register('Ed'),
    ];
    const [wa, wb, wc, wd, we] = [
      await open(a.token),
      await open(b.token),
      await open(c.token),
      await open(d.token),
      await open(e.token),
    ];
    at(a.id, tip.x, tip.z);
    at(b.id, tip.x + 300, tip.z); // near
    at(c.id, tip.x + 5000, tip.z); // far
    at(d.id, tip.x, tip.z, 120_000); // stale position
    // e: never sent a position
    assert.equal((await put(a.token, 'stoneA0001')).status, 200);
    assert.equal((await put(a.token, 'stoneA0001')).status, 200); // idempotent retry: no second push
    await new Promise((r) => setTimeout(r, 150));
    const stones = (w: { got: ServerMsg[] }) => w.got.filter((m) => m.t === 'stone');
    assert.deepEqual(stones(wb), [
      { t: 'stone', cairn: city.id, id: 'stoneA0001', by: 'Ada', at: clock.now - (clock.now % 86_400_000) },
    ]);
    for (const w of [wa, wc, wd, we]) assert.equal(stones(w).length, 0);
    assert.equal((await put(a.token, 'stoneA0002')).status, 409); // refused: nothing pushed
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(stones(wb).length, 1);
    for (const w of [wa, wb, wc, wd, we]) w.ws.close();
  });
});
