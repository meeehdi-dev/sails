import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { parseServerMsg, type ServerMsg } from '../src/shared/protocol.ts';
import { worldClock } from '../src/world/clock.ts';
import { festivalOffsetMs } from '../src/world/festival.ts';
import { islandsInCell } from '../src/world/gen.ts';
import { beaconOf } from '../src/world/lighthouse.ts';
import { secretInCell } from '../src/world/secrets.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import { cityById } from '../src/world/atlas.ts';
import { openDb } from './db.ts';
import { useServer } from './testkit.ts';

const clock = { now: 1_800_000_000_000 };
const isles = Array.from({ length: 300 }, (_, i) => islandsInCell(i + 3, 9, WORLD_SEED)).flat();
const cities = isles.filter((i) => i.city);
const lit = cities.find((i) => beaconOf(i, WORLD_SEED) !== null)!;
const [plain, plain2] = isles.filter((i) => !i.city) as [(typeof isles)[number], (typeof isles)[number]];
const secret = (() => {
  for (let c = 0; c < 200; c++) {
    const s = secretInCell(c, 4, WORLD_SEED);
    if (s) return s;
  }
  throw new Error('no secret');
})();

describe('visits and live discoveries', () => {
  const { kit, fresh, call, register, visit } = useServer(clock);
  const near = (id: string, x: number, z: number): void => void kit().ctx.positions.set(id, { x, z, at: clock.now });

  it('needs a token and a known place of the right kind', async () => {
    fresh();
    const a = await register('Ada');
    assert.equal((await visit('visit', cities[0]!.id)).status, 401);
    assert.equal((await call('/v1/visits')).status, 401);
    assert.equal((await visit('bottle', cities[0]!.id, a.token)).status, 422);
    assert.equal((await visit('visit', plain.id, a.token)).status, 422); // a plain island is passed, not visited
    assert.equal((await visit('pass', cities[0]!.id, a.token)).status, 422);
    assert.equal((await visit('sight', plain.id, a.token)).status, 422);
    assert.equal((await visit('visit', 'nope', a.token)).status, 422);
    assert.equal((await visit('secret', '999999999,1', a.token)).status, 422);
    assert.equal((await visit('festival', 'celtic:' + cities[0]!.id, a.token)).status, 422); // no festival now
    assert.equal((await call('/v1/discoveries', { method: 'POST' }, a.token)).status, 410);
  });

  it('records once per player with a server-made date, hour and moon; GET returns only your own', async () => {
    fresh();
    const [a, b] = [await register('Cy'), await register('Di')];
    const id = cities[1]!.id;
    const r1 = (await (await visit('visit', id, a.token)).json()) as {
      isNew: boolean;
      stamp: { at: number; hour: number; moon: number };
      you: boolean;
    };
    const w = worldClock(clock.now, { worldSec: 0, hour: 0, day: 0, moon: 0, night: false });
    assert.equal(r1.isNew, true);
    assert.equal(r1.you, true);
    assert.equal(r1.stamp.at, clock.now);
    assert.ok(Math.abs(r1.stamp.hour - w.hour) < 0.001 && Math.abs(r1.stamp.moon - w.moon) < 0.001);
    clock.now += 60_000;
    const r2 = (await (await visit('visit', id, a.token)).json()) as typeof r1;
    assert.deepEqual([r2.isNew, r2.stamp.at], [false, r1.stamp.at]); // idempotent: the first stamp stays
    const rb = (await (await visit('visit', id, b.token)).json()) as typeof r1 & { first: { name: string } };
    assert.deepEqual([rb.isNew, rb.you, rb.first.name], [true, false, 'Cy']); // both visited; Cy was first
    const mine = (await (await call('/v1/visits', {}, a.token)).json()) as { visits: { key: string }[] };
    assert.deepEqual(
      mine.visits.map((v) => v.key),
      [id],
    );
    const rp = (await (await visit('pass', plain.id, a.token)).json()) as { first: { name: string } };
    assert.equal(rp.first.name, 'Cy');
    assert.equal(((await (await visit('sight', lit.id, a.token)).json()) as { first: unknown }).first, null); // a sighting claims nothing
  });

  it('hidden spots and festivals need a fresh nearby position; a festival must be on tonight', async () => {
    fresh();
    const a = await register('Ed');
    assert.equal((await visit('secret', secret.id, a.token)).status, 403);
    near(a.id, secret.x + 3000, secret.z);
    assert.equal((await visit('secret', secret.id, a.token)).status, 403);
    near(a.id, secret.x + 20, secret.z);
    assert.equal((await visit('secret', secret.id, a.token)).status, 200);

    const city = cities[2]!;
    const theme = cityById(city.id, WORLD_SEED, null)!.theme;
    clock.now += festivalOffsetMs(clock.now, theme);
    near(a.id, city.x, city.z);
    assert.equal((await visit('festival', `${theme}:${city.id}`, a.token)).status, 200);
    assert.equal(
      (await visit('festival', `${theme === 'celtic' ? 'puerto' : 'celtic'}:${city.id}`, a.token)).status,
      422,
    );
  });

  it('broadcasts a first discovery to the other connected players, aggregated', async () => {
    fresh();
    const [a, b] = [await register('Fay'), await register('Gus')];
    const open = (token: string) =>
      new Promise<{ ws: WebSocket; got: ServerMsg[] }>((resolve, reject) => {
        const ws = new WebSocket(kit().url);
        const got: ServerMsg[] = [];
        ws.on('message', (d) => {
          const m = parseServerMsg(Buffer.from(d as Buffer).toString());
          if (!m) return;
          if (m.t === 'welcome') resolve({ ws, got });
          else got.push(m);
        });
        ws.once('open', () => ws.send(JSON.stringify({ t: 'auth', token })));
        ws.once('error', reject);
      });
    const [wa, wb] = [await open(a.token), await open(b.token)];
    const found = (w: { got: ServerMsg[] }) => w.got.filter((m) => m.t === 'found');
    const fresh4 = cities.slice(10, 14);
    for (const c of fresh4) assert.equal((await visit('visit', c.id, a.token)).status, 200);
    await visit('visit', fresh4[0]!.id, b.token); // not a first: no broadcast
    await visit('pass', plain2.id, a.token); // a plain island: nothing pushed
    await new Promise((r) => setTimeout(r, 150));
    const f = found(wb) as Extract<ServerMsg, { t: 'found' }>[];
    assert.deepEqual(
      f.map((m) => [m.id, m.by, m.notify]),
      fresh4.slice(0, 3).map((c) => [c.id, 'Fay', true]), // over the pop-up budget (4th) and plain islands: nothing is pushed
    );
    assert.ok(f.every((m) => m.at % 86_400_000 === 0)); // day precision
    assert.equal(found(wa).length, 0); // the discoverer already knows
    wa.ws.close();
    wb.ws.close();
  });
});

describe('own record', () => {
  it('never cuts stamps; caps passes and sightings separately, newest kept', () => {
    const db = openDb(':memory:');
    db.createPlayer({ id: 'p', name: 'Pat' }, 'h', 0);
    const add = (kind: string, key: string, at: number): void =>
      void db.addVisit('p', { kind, key, at, hour: 1, moon: 0 });
    for (let i = 0; i < 6; i++) add('pass', `p${i}`, 10 + i);
    for (let i = 0; i < 6; i++) add('sight', `s${i}`, 20 + i);
    add('visit', 'v', 1);
    add('secret', 'q', 2);
    add('festival', 'f', 3);
    const got = db.visitsOf('p', 2).map((v) => v.key);
    assert.deepEqual(got, ['v', 'q', 'f', 'p4', 'p5', 's4', 's5']);
    assert.equal(db.visitsOf('p', 100).length, 15);
    db.close();
  });
});
