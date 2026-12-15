import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseClientMsg, parseServerMsg } from './protocol.ts';

test('pos: sanitized (wrapped yaw, clamped speed, unknown boat, non-finite rejected)', () => {
  const m = parseClientMsg(JSON.stringify({ t: 'pos', x: 1, z: 2, yaw: 7, speed: 99, boat: 'nope', lamp: 1 }));
  assert.equal(m?.t, 'pos');
  if (m?.t !== 'pos') return;
  assert.ok(Math.abs(m.yaw - (7 - 2 * Math.PI)) < 1e-9);
  assert.equal(m.speed, 20);
  assert.equal(m.boat, 'quaternius');
  assert.equal(m.lamp, false);
  assert.equal(parseClientMsg('{"t":"pos","x":null,"z":2,"yaw":0,"speed":0}'), null);
  assert.equal(parseClientMsg('{"t":"pos","x":1e9,"z":2,"yaw":0,"speed":0}'), null);
  assert.equal(parseClientMsg('{"t":"gesture","kind":"shout"}'), null);
  assert.deepEqual(parseClientMsg('{"t":"gesture","kind":"wave"}'), { t: 'gesture', kind: 'wave' });
});

test('server messages: snap drops bad players, names are re-validated', () => {
  const good = { id: 'a', name: 'Ada', x: 1, z: 2, yaw: 0, speed: 1, boat: 'poly-1', lamp: true, t: 5 };
  const m = parseServerMsg(
    JSON.stringify({ t: 'snap', players: [good, { ...good, name: '<b>' }, { ...good, x: 'q' }, 3] }),
  );
  assert.equal(m?.t === 'snap' && m.players.length, 1);
  assert.equal(parseServerMsg('{"t":"join","id":"a","name":"<img>"}'), null);
  assert.deepEqual(parseServerMsg('{"t":"leave","id":"a"}'), { t: 'leave', id: 'a' });
  assert.deepEqual(parseServerMsg('{"t":"gesture","from":"a","kind":"flash"}'), {
    t: 'gesture',
    from: 'a',
    kind: 'flash',
  });
});

test('found: validated island id and name, notify only when true', () => {
  const f = { t: 'found', id: '3,-7,2', by: 'Ada', at: 5, notify: true };
  assert.deepEqual(parseServerMsg(JSON.stringify(f)), f);
  assert.equal((parseServerMsg(JSON.stringify({ ...f, notify: 'yes' })) as { notify: boolean }).notify, false);
  for (const bad of [{ id: 'x' }, { by: '<b>' }, { at: -1 }, { at: 'z' }])
    assert.equal(parseServerMsg(JSON.stringify({ ...f, ...bad })), null);
});

test('pos: hoist is optional, clamped to 0..1, rounded, dropped when not finite', () => {
  const base = { t: 'pos', x: 1, z: 2, yaw: 0, speed: 0 };
  const hoist = (h: unknown) => (parseClientMsg(JSON.stringify({ ...base, hoist: h })) as { hoist?: number }).hoist;
  assert.equal(hoist(0.456), 0.46);
  assert.equal(hoist(7), 1);
  assert.equal(hoist(-2), 0);
  for (const bad of ['x', null, true]) assert.equal(hoist(bad), undefined);
  assert.equal('hoist' in parseClientMsg(JSON.stringify(base))!, false);
  const snap = parseServerMsg(
    JSON.stringify({ t: 'snap', players: [{ id: 'a', name: 'Ada', ...base, t: 5, hoist: 0.5 }] }),
  );
  assert.equal(snap?.t === 'snap' && snap.players[0]!.hoist, 0.5);
});
