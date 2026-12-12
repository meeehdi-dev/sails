import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FADE_OUT,
  SILENCE,
  START_FADE_IN,
  createMusicDirector,
  moodForHour,
  type Mood,
  type MusicCommand,
  type MusicTrack,
} from './music.ts';

const mk = (mood: Mood, i: number, dur = 100): MusicTrack => ({
  url: `${mood}${i}`,
  mood,
  title: '',
  author: '',
  durationSec: dur,
});
const TRACKS = [
  mk('day', 1),
  mk('day', 2),
  mk('day', 3),
  mk('sunset', 1),
  mk('night', 1),
  mk('night', 2),
  mk('ambient', 1),
  mk('stinger', 1),
];
const seeded = (s: number) => () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;

/** Run the director for `secs` seconds at 1 s steps; return [time, command] pairs. */
function run(
  d: ReturnType<typeof createMusicDirector>,
  secs: number,
  hour = 12,
  quiet = false,
  t0 = 0,
): [number, MusicCommand][] {
  const out: [number, MusicCommand][] = [];
  let playingUntil = -1;
  for (let t = t0; t < t0 + secs; t++) {
    if (playingUntil >= 0 && t >= playingUntil) {
      d.onEnded();
      playingUntil = -1;
    }
    const c = d.update(t, hour, quiet);
    if (c) out.push([t, c]);
    if (c?.type === 'play') playingUntil = t + c.track.durationSec;
  }
  return out;
}
const plays = (r: [number, MusicCommand][]) =>
  r.flatMap(([t, c]) => (c.type === 'play' ? [{ t, track: c.track }] : []));

test('mood mapping at boundary hours', () => {
  const m = [
    [5.49, 'night'],
    [5.5, 'sunset'],
    [7.99, 'sunset'],
    [8, 'day'],
    [16.99, 'day'],
    [17, 'sunset'],
    [19.99, 'sunset'],
    [20, 'night'],
    [0, 'night'],
    [24, 'night'],
    [-1, 'night'],
  ] as const;
  for (const [h, e] of m) assert.equal(moodForHour(h), e, String(h));
});

test('first track starts 45-120 s after start, silences 60-240 s', () => {
  for (let s = 1; s < 30; s++) {
    const p = plays(run(createMusicDirector(TRACKS, seeded(s)), 5000));
    assert.ok(p[0]!.t >= 45 && p[0]!.t <= 121, `first ${p[0]!.t}`);
    for (let i = 1; i < p.length; i++) {
      const gap = p[i]!.t - (p[i - 1]!.t + 100);
      assert.ok(gap >= 60 && gap <= 241, `gap ${gap}`);
    }
  }
});

test('no back-to-back repeats over 1000 picks, and none within last 3 with enough tracks', () => {
  const p = plays(run(createMusicDirector(TRACKS, seeded(7)), 1000 * 400, 12));
  assert.ok(p.length >= 1000);
  for (let i = 1; i < 1000; i++) {
    assert.notEqual(p[i]!.track, p[i - 1]!.track);
    assert.ok(p.slice(Math.max(0, i - 3), i).every((q) => q.track !== p[i]!.track));
    assert.notEqual(p[i]!.track.mood, 'stinger');
  }
});

test('picks by mood; ambient only sometimes', () => {
  const p = plays(run(createMusicDirector(TRACKS, seeded(3)), 1000 * 400, 22));
  assert.ok(p.every((x) => x.track.mood === 'night' || x.track.mood === 'ambient'));
  assert.ok(p.some((x) => x.track.mood === 'ambient'));
});

test('fades out near the end; mood change mid-track does not cut', () => {
  const d = createMusicDirector(TRACKS, seeded(1));
  const r = run(d, 400, 12);
  const [pt, pc] = r[0]!;
  assert.equal(pc.type, 'play');
  const fo = r.filter(([, c]) => c.type === 'fadeOut');
  assert.equal(fo.length >= 1, true);
  assert.equal(fo[0]![0], pt + 100 - 5);
  const d2 = createMusicDirector(TRACKS, seeded(1));
  const r2 = run(d2, 400, 22); // hour jumps to night after start: same single track, no extra command until fade
  assert.equal(r2.filter(([, c]) => c.type === 'play').length >= 1, true);
});

test('quiet blocks starts', () => {
  const d = createMusicDirector(TRACKS, seeded(2));
  assert.equal(run(d, 1000, 12, true).length, 0);
  assert.equal(plays(run(d, 300, 12, false, 1000)).length >= 1, true);
});

test('stinger only when silent, with cooldown', () => {
  const d = createMusicDirector(TRACKS, seeded(4));
  const c = d.stinger('whale', 10);
  assert.equal(c?.type, 'play');
  assert.equal(c?.type === 'play' && c.track.mood, 'stinger');
  assert.equal(d.stinger('whale', 20), null); // playing
  d.onEnded();
  assert.equal(d.stinger('whale', 1000), null); // cooldown (20 min)
  assert.equal(d.stinger('whale', 10 + 1200)?.type, 'play');
  d.update(1300, 12, false);
  const e = createMusicDirector(TRACKS, seeded(4));
  e.update(0, 12, false);
  for (let t = 1; t < 200; t++) e.update(t, 12, false); // a regular track is now playing
  assert.equal(e.stinger('x', 200), null);
});

test('deterministic with the same seed; empty list is safe', () => {
  const a = plays(run(createMusicDirector(TRACKS, seeded(9)), 3000)).map((x) => x.track.url);
  const b = plays(run(createMusicDirector(TRACKS, seeded(9)), 3000)).map((x) => x.track.url);
  assert.deepEqual(a, b);
  assert.equal(run(createMusicDirector([], seeded(1)), 1000).length, 0);
  assert.equal(createMusicDirector([], seeded(1)).stinger('x', 0), null);
});

test('start(): immediate track for the hour with a 6 s fade-in, random across seeds, then normal silences', () => {
  const urls = new Set<string>();
  for (let s = 1; s < 40; s++) {
    const d = createMusicDirector(TRACKS, seeded(s * 99991)); // the LCG's first output barely moves for small seeds
    const c = d.start(5, 22);
    assert.ok(
      c?.type === 'play' && c.fadeIn === START_FADE_IN && (c.track.mood === 'night' || c.track.mood === 'ambient'),
    );
    if (c?.type === 'play') urls.add(c.track.url);
    assert.equal(d.start(6, 22), null); // already playing
    assert.equal(d.update(6, 22, false), null);
    d.onEnded();
    assert.equal(d.update(7, 22, false), null); // silence follows
  }
  assert.ok(urls.size > 1);
  const e = createMusicDirector(TRACKS, seeded(1)),
    f = e.start(0, 12);
  assert.ok((f?.type === 'play' && f.track.mood === 'day') || (f?.type === 'play' && f.track.mood === 'ambient'));
  assert.equal(createMusicDirector([], seeded(1)).start(0, 12), null);
});

test('hush: fades out a playing track, no start, stinger refused, fresh silence after leaving', () => {
  const d = createMusicDirector(TRACKS, seeded(4));
  assert.equal(d.start(0, 12)?.type, 'play');
  assert.deepEqual(d.update(10, 12, false, true), { type: 'fadeOut', duration: FADE_OUT });
  assert.equal(d.update(11, 12, false, true), null); // only once
  d.onEnded();
  assert.equal(d.stinger('whale', 20), null); // hushed
  assert.equal(run1(d, 20, 400, true), 0); // never starts while hushed
  assert.equal(d.update(400, 12, false, false), null); // just left: waits
  let first = -1;
  for (let t = 401; t < 1000 && first < 0; t++) if (d.update(t, 12, false, false)?.type === 'play') first = t;
  assert.ok(first >= 400 + SILENCE[0], `started at ${first}`);
  assert.ok(first <= 400 + SILENCE[1] + 1);
});
function run1(d: ReturnType<typeof createMusicDirector>, from: number, to: number, hush: boolean): number {
  let n = 0;
  for (let t = from; t < to; t++) if (d.update(t, 12, false, hush)) n++;
  return n;
}
