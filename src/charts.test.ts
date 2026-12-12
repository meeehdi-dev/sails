/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chartSecret, chartGhost, chartIsle, chartVisited, loadCharts, sanitizeCharts, saveCharts } from './charts.ts';

function mem(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
  } as Storage;
}

test('sanitize drops junk, dedupes, and never keeps a visited ghost', () => {
  const c = sanitizeCharts({ ghost: ['1,2,0', '1,2,0', 'x', 5, '3,4,0'], visited: ['3,4,0', null], isles: '1,1,1' });
  assert.deepEqual(c, { ghost: ['1,2,0'], visited: ['3,4,0'], isles: [], secrets: [] });
  assert.deepEqual(sanitizeCharts(null), { ghost: [], visited: [], isles: [], secrets: [] });
});

test('a visit turns the ghost solid; persists per seed', () => {
  const s = mem(),
    c = loadCharts(1, s);
  assert.ok(chartGhost(c, '1,2,0'));
  assert.ok(!chartGhost(c, '1,2,0'));
  assert.ok(chartIsle(c, '2,2,1'));
  assert.ok(chartVisited(c, '1,2,0'));
  assert.deepEqual(c.ghost, []);
  assert.ok(!chartGhost(c, '1,2,0'));
  assert.ok(saveCharts(1, c, s));
  assert.deepEqual(loadCharts(1, s), { ghost: [], visited: ['1,2,0'], isles: ['2,2,1'], secrets: [] });
  assert.deepEqual(loadCharts(2, s), { ghost: [], visited: [], isles: [], secrets: [] });
});

test('secrets: ids are cell ids, deduped, persisted', () => {
  const s = mem(),
    c = loadCharts(1, s);
  assert.ok(chartSecret(c, '3,-4'));
  assert.ok(!chartSecret(c, '3,-4'));
  assert.deepEqual(sanitizeCharts({ secrets: ['3,-4', '3,-4', '1,2,0', 'x'] }).secrets, ['3,-4']);
  assert.ok(saveCharts(1, c, s));
  assert.deepEqual(loadCharts(1, s).secrets, ['3,-4']);
});
