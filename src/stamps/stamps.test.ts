import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { VisitRow } from '../shared/discoveries.ts';
import { islandsInCell } from '../world/gen.ts';
import { collectStamps } from './stamps.ts';

test('collect: stamps come from server visit rows with their date, hour and moon', () => {
  const seed = 1234;
  const city = Array.from({ length: 40 }, (_, c) => c - 20)
    .flatMap((c) => islandsInCell(c, 5, seed))
    .find((i) => i.city)!;
  const row = (kind: VisitRow['kind'], key: string): VisitRow => ({
    kind,
    key,
    at: 1_800_000_000_000,
    hour: 13.5,
    moon: 0.25,
  });
  const list = collectStamps(
    [
      row('visit', city.id),
      row('visit', 'bogus'),
      row('sight', city.id),
      row('pass', city.id),
      row('festival', 'celtic:x'),
    ],
    seed,
  );
  assert.equal(list.length, 2); // the sighting is a map mark, not a stamp; bogus ids and a 'pass' on a city are dropped
  const c = list.find((v) => v.kind === 'city')!;
  assert.deepEqual([c.at, c.hour, c.moon], [1_800_000_000_000, 13.5, 0.25]);
  assert.ok(c.theme && c.name);
  const f = list.find((v) => v.kind === 'festival')!;
  assert.equal(f.ink, '#b07d12');
  assert.ok(f.name);
});

test('collect: a passed uninhabited island gets a light islet stamp; cities keep their own', () => {
  const seed = 1234;
  const isles = Array.from({ length: 40 }, (_, c) => c - 20).flatMap((c) => islandsInCell(c, 5, seed));
  const plain = isles.find((i) => !i.city)!;
  const when = { at: 1_800_000_000_000, hour: 9, moon: 0.5 };
  const list = collectStamps([{ kind: 'pass', key: plain.id, ...when }], seed);
  assert.equal(list.length, 1);
  assert.deepEqual(
    [list[0]!.kind, list[0]!.name, list[0]!.theme, list[0]!.at],
    ['isle', 'Uncharted isle', null, when.at],
  );
  assert.equal(collectStamps([{ kind: 'pass', key: 'nope', ...when }], seed).length, 0);
});
