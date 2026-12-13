import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PHRASES } from '../shared/phrases.ts';
import { mulberry32 } from '../world/rng.ts';
import { resolveHint } from '../world/secrets.ts';
import {
  TEMPLATE_IDS,
  bottleText,
  isSpecial,
  makeBottle,
  sanitizeBottle,
  templateKind,
  type Bottle,
} from './content.ts';
import { addFound, loadLog, sanitizeLog } from './log.ts';

const store: Record<string, string> = {};
const mem = (): Storage => {
  for (const k of Object.keys(store)) delete store[k];
  return {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => void (store[k] = v),
  } as unknown as Storage;
};

test('phrase ids are unique', () => {
  assert.equal(new Set(PHRASES.map((p) => p.id)).size, PHRASES.length);
});

test('about 20 templates, every kind present, all text resolves', () => {
  assert.ok(TEMPLATE_IDS.length >= 19 && TEMPLATE_IDS.length <= 28);
  for (const k of ['letter', 'song', 'light', 'hint'])
    assert.ok(
      TEMPLATE_IDS.some((t) => templateKind(t) === k),
      k,
    );
  const rng = mulberry32(5);
  for (let i = 0; i < 300; i++) {
    const b = makeBottle(rng, { seed: 7, x: 0, z: 0 });
    assert.deepEqual(sanitizeBottle(JSON.parse(JSON.stringify(b))), b);
    const t = bottleText(b);
    assert.ok(t && t.lines.length > 0);
    assert.ok(t.lines.every((l) => !l.includes('{')));
  }
});

test('forced kinds, and a light with no city in range falls back to a letter', () => {
  const rng = mulberry32(1);
  assert.equal(makeBottle(rng, { seed: 7, x: 0, z: 0, kind: 'song' }).kind, 'song');
  let light = 0;
  for (let i = 0; i < 20; i++) {
    const b = makeBottle(rng, { seed: 7, x: 0, z: 0, kind: 'light' });
    if (b.kind === 'light') light++;
    assert.ok(b.kind === 'light' || b.kind === 'letter');
  }
  assert.ok(light > 0);
});

test('hint bottles resolve to a real spot, survive the sanitizer and read well; with none in range they become letters', () => {
  const rng = mulberry32(8);
  let hints = 0;
  for (let i = 0; i < 200; i++) {
    const x = (rng() - 0.5) * 30000,
      z = (rng() - 0.5) * 30000;
    const b = makeBottle(rng, { seed: 7, x, z, kind: 'hint' });
    assert.ok(b.kind === 'hint' || b.kind === 'letter');
    if (b.kind !== 'hint') continue;
    hints++;
    assert.ok('params' in b.body && resolveHint(b.body.params, 7));
    assert.deepEqual(sanitizeBottle(JSON.parse(JSON.stringify(b))), b);
    const t = bottleText(b)!;
    assert.ok(t.lines.every((l) => !l.includes('{') && !l.includes('undefined')));
  }
  assert.ok(hints > 50, String(hints));
  assert.equal(
    sanitizeBottle({
      id: 'h1',
      kind: 'hint',
      source: 'local',
      body: {
        templateId: 'hint-wreck-city',
        params: { spot: 'x', ref: '1,1,0', dir: 'north', dist: 'a short sail', name: 'A' },
      },
    }),
    null,
  );
});

test('some templates are special', () => {
  const rng = mulberry32(3);
  let n = 0;
  for (let i = 0; i < 400; i++) if (isSpecial(makeBottle(rng, { seed: 7, x: 0, z: 0, kind: 'letter' }))) n++;
  assert.ok(n > 0 && n < 200);
});

test('sanitizer drops unknown templates and junk', () => {
  const ok = { id: 'a1', kind: 'letter', source: 'local', body: { templateId: 'tea', params: {} } };
  assert.ok(sanitizeBottle(ok));
  for (const bad of [
    null,
    5,
    {},
    { ...ok, body: { templateId: 'nope', params: {} } },
    { ...ok, kind: 'song' }, // template kind mismatch
    { ...ok, kind: 'wat' },
    { ...ok, id: '../x' },
    { ...ok, source: 'remote' }, // remote bottles need phrases and a name
    { ...ok, body: { templateId: 'song-folded', params: {} }, kind: 'song' }, // missing theme
    { ...ok, body: { templateId: 'light-chart', params: { island: 'x', name: 'y' } }, kind: 'light' },
  ])
    assert.equal(sanitizeBottle(bad), null, JSON.stringify(bad));
});

test('remote bottles: unknown phrase ids are dropped, at most 3 kept, name validated', () => {
  const r = {
    id: 'r1',
    kind: 'letter',
    source: 'remote',
    from: ' Marin ',
    body: { phrases: ['hello', 'nope', 'moon', 'sunset', 'tea'] },
  };
  const b = sanitizeBottle(r) as Bottle;
  assert.deepEqual(b.body, { phrases: ['hello', 'moon', 'sunset'] });
  assert.equal(b.from, 'Marin');
  assert.equal(bottleText(b)?.sign, 'from Marin');
  assert.deepEqual((sanitizeBottle({ ...r, body: { phrases: ['hello', 'hello', 'moon'] } }) as Bottle).body, {
    phrases: ['hello', 'moon'],
  });
  assert.equal(sanitizeBottle({ ...r, body: { phrases: ['nope'] } }), null);
  assert.equal(sanitizeBottle({ ...r, from: 'x' }), null);
  assert.equal(sanitizeBottle({ ...r, body: { templateId: 'tea', params: {} } }), null);
});

test('the log survives a reload, dedupes, and sanitizes junk', () => {
  const s = mem();
  const b = makeBottle(mulberry32(9), { seed: 7, x: 0, z: 0, kind: 'letter' });
  assert.equal(addFound({ bottle: b, at: 1000 }, s), true);
  assert.equal(addFound({ bottle: b, at: 2000 }, s), false);
  const back = loadLog(s);
  assert.equal(back.length, 1);
  assert.deepEqual(back[0], { bottle: b, at: 1000 });
  assert.deepEqual(sanitizeLog('x'), []);
  assert.deepEqual(sanitizeLog([{ bottle: b, at: -1 }, { at: 3 }, null]), []);
});
