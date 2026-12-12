import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SAVE_KEY, createAutosave, defaultSave, loadSave, writeSave, type SaveData } from './save.ts';
import { DEFAULT_SETTINGS } from './settings.ts';
import { WORLD_SEED } from './world/state.ts';

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string): string | null {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.m.set(k, v);
  }
}
const mem = (): Storage => new MemStorage() as unknown as Storage;
const world = { seed: WORLD_SEED, x: 1, z: -2, yaw: 0.5 };

test('round-trip', () => {
  const s = mem();
  const d: SaveData = { version: 1, settings: { ...DEFAULT_SETTINGS, quality: 'low' }, world, savedAt: 123 };
  assert.ok(writeSave(d, s));
  assert.deepEqual(loadSave(s), { ...d, settings: { ...d.settings, volume: { ...DEFAULT_SETTINGS.volume } } });
});
test('empty, corrupted and wrong version fall back to defaults', () => {
  const s = mem();
  assert.deepEqual(loadSave(s), defaultSave());
  s.setItem(SAVE_KEY, '{nope');
  assert.deepEqual(loadSave(s), defaultSave());
  s.setItem(SAVE_KEY, JSON.stringify({ version: 2, world }));
  assert.deepEqual(loadSave(s), defaultSave());
  s.setItem(SAVE_KEY, 'null');
  assert.deepEqual(loadSave(s), defaultSave());
});
test('bad world numbers drop the world only', () => {
  const s = mem();
  for (const bad of [{ x: NaN }, { z: Infinity }, { seed: -1 }, { seed: 2 ** 32 }, { seed: 1.5 }, { seed: 42 }]) {
    s.setItem(SAVE_KEY, JSON.stringify({ version: 1, settings: { quality: 'low' }, world: { ...world, ...bad } }));
    const l = loadSave(s);
    assert.equal(l.world, null);
    assert.equal(l.settings.quality, 'low');
  }
  s.setItem(SAVE_KEY, '{"version":1,"world":{"seed":' + WORLD_SEED + ',"x":1e999,"z":0,"yaw":0}}');
  assert.equal(loadSave(s).world, null);
});
test('old saves: other seed resets the world, settings stay, hour is ignored', () => {
  const s = mem();
  s.setItem(
    SAVE_KEY,
    JSON.stringify({ version: 1, settings: { quality: 'low' }, world: { ...world, seed: 42, hour: 3 } }),
  );
  const l = loadSave(s);
  assert.equal(l.world, null);
  assert.equal(l.settings.quality, 'low');
  s.setItem(SAVE_KEY, JSON.stringify({ version: 1, world: { ...world, hour: 3 } }));
  assert.deepEqual(loadSave(s).world, world);
});
test('quota error is swallowed', () => {
  const s = {
    getItem: () => null,
    setItem: () => {
      throw new DOMException('full', 'QuotaExceededError');
    },
  } as unknown as Storage;
  assert.equal(writeSave(defaultSave(), s), false);
});
test('flush writes; null world keeps the previous one', () => {
  const s = mem();
  let w: typeof world | null = world;
  const a = createAutosave(
    () => w,
    () => DEFAULT_SETTINGS,
    { storage: s },
  );
  a.flush();
  assert.deepEqual(loadSave(s).world, world);
  w = null;
  a.flush();
  assert.deepEqual(loadSave(s).world, world);
});
