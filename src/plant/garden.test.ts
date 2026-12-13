import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGarden, type Garden } from './garden.ts';
import { SAIL_SEC, emptyPot, plant } from './growth.ts';
import { defaultGarden, type GardenState } from './store.ts';

class Mem {
  data: Record<string, string> = {};
  getItem(k: string): string | null {
    return this.data[k] ?? null;
  }
  setItem(k: string, v: string): void {
    this.data[k] = v;
  }
}
const mem = (): Storage => new Mem() as unknown as Storage;
const D = 20_000;
function setup(
  over: Partial<GardenState> = {},
  storage: Storage = mem(),
): { g: Garden; day: { v: number }; storage: Storage } {
  const day = { v: D };
  const initial: GardenState = { ...defaultGarden(), pots: [plant(emptyPot(), 'monstera', D)], ...over };
  return { g: createGarden({ persist: () => true, day: () => day.v, storage, initial }), day, storage };
}
const run = (g: Garden, sec: number, sailing: boolean): void => {
  for (let i = 0; i < sec * 10; i++) g.tick(0.1, sailing);
};

test('tick grows only while sailing', () => {
  const { g, day } = setup();
  day.v = D + 1;
  run(g, SAIL_SEC + 10, false);
  assert.equal(g.pot.stage, 0);
  run(g, SAIL_SEC / 2, true);
  assert.equal(g.pot.stage, 0);
  run(g, SAIL_SEC / 2 + 2, true);
  assert.equal(g.pot.stage, 1);
});

test('rain waters only with the porthole open, a planted pot, once a date', () => {
  const a = setup();
  a.g.rain(true);
  assert.equal(a.g.pot.water, 0); // closed
  a.g.setOpen(true);
  a.g.rain(false);
  assert.equal(a.g.pot.water, 0);
  a.g.rain(true);
  a.g.rain(true);
  assert.equal(a.g.pot.water, 1);
  a.day.v = D + 1;
  run(a.g, 1.1, false); // the date is read on the next tick
  a.g.rain(true);
  assert.equal(a.g.pot.water, 2);
  const e = setup({ pots: [emptyPot()], open: true });
  e.g.rain(true);
  assert.equal(e.g.pot.species, null);
});

test('city seed is given once per species; seeds cap and persist', () => {
  const s = setup();
  assert.equal(s.g.cityGift('motu')?.id, 'monstera');
  assert.equal(s.g.cityGift('motu'), null);
  assert.equal(s.g.state.seeds['monstera'], 1);
  const again = createGarden({ persist: () => true, day: () => D, storage: s.storage });
  assert.equal(again.state.seeds['monstera'], 1);
  assert.deepEqual(again.state.given, ['monstera']);
  assert.equal(again.cityGift('motu'), null);
});

test('sailed seconds persist across a reload and keep adding up', () => {
  const s = setup();
  s.day.v = D + 1;
  run(s.g, 100.5, true);
  s.g.flush();
  const g2 = createGarden({ persist: () => true, day: () => D + 1, storage: s.storage });
  assert.ok(g2.pot.sec > 90);
  run(g2, 205, true);
  assert.equal(g2.pot.stage, 1);
});

test('water, gather and sow round trip; nothing is written when persist is off', () => {
  const s = setup({ pots: [{ ...plant(emptyPot(), 'monstera', D), stage: 5 }] });
  assert.ok(s.g.waterByHand());
  assert.ok(!s.g.waterByHand());
  assert.equal(s.g.gather(), 1);
  assert.equal(s.g.state.seeds['monstera'], 1);
  assert.ok(s.g.sow('monstera'));
  assert.equal(s.g.pot.stage, 0);
  const off = createGarden({ persist: () => false, storage: s.storage, initial: defaultGarden() });
  off.addSeed('glowcap');
  const g3 = createGarden({ persist: () => true, day: () => D, storage: s.storage });
  assert.equal(g3.state.seeds['glowcap'], undefined);
});
