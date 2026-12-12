import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeAudioState,
  windParams,
  washParams,
  seaParams,
  lapRate,
  type WindParams,
  type WashParams,
  type SeaParams,
} from './state.ts';

const wind: WindParams = { gain: 0, bandFreq: 0, lowFreq: 0, whistleGain: 0, whistleFreq: 0 };
const wash: WashParams = { gain: 0, freq: 0, lowFreq: 0 };
const sea: SeaParams = { gain: 0, freq: 0, swell: 0 };
const st = (o: Partial<ReturnType<typeof makeAudioState>>) => ({ ...makeAudioState(), ...o });

test('monotonic in speed', () => {
  let pw = windParams(st({ speed: 0 }), { ...wind }),
    ps = washParams(st({ speed: 0.5 }), { ...wash });
  for (let v = 0.5; v <= 7; v += 0.5) {
    const w = windParams(st({ speed: v }), { ...wind });
    assert.ok(w.gain >= pw.gain && w.bandFreq >= pw.bandFreq && w.whistleGain >= pw.whistleGain);
    pw = w;
    const h = washParams(st({ speed: v }), { ...wash });
    assert.ok(h.gain >= ps.gain && h.freq >= ps.freq);
    ps = h;
  }
});

test('bounded and finite for weird inputs', () => {
  const vals = [0, -5, 1e9, -1e9, NaN, Infinity, -Infinity, 3];
  for (const speed of vals)
    for (const heaveVel of vals)
      for (const waveHeight of vals)
        for (const windStrength of vals)
          for (const night of vals) {
            const s = st({ speed, heaveVel, waveHeight, windStrength, night, maxSpeed: speed > 100 ? 0 : 7 });
            const w = windParams(s, wind),
              h = washParams(s, wash),
              e = seaParams(s, sea);
            for (const g of [w.gain, w.whistleGain, h.gain, e.gain, e.swell]) assert.ok(g >= 0 && g <= 1, `gain ${g}`);
            for (const f of [w.bandFreq, w.lowFreq, w.whistleFreq, h.freq, e.freq])
              assert.ok(Number.isFinite(f) && f >= 50 && f <= 8000, `freq ${f}`);
            assert.ok(w.gain + w.whistleGain + h.gain + e.gain <= 0.7 + 1e-9);
          }
});

test('night calms the wind', () => {
  const d = windParams(st({ night: 0, speed: 5 }), { ...wind }),
    n = windParams(st({ night: 1, speed: 5 }), { ...wind });
  assert.ok(n.bandFreq < d.bandFreq && n.lowFreq < d.lowFreq && n.gain < d.gain);
});

test('wind ~0 at standstill (breeze floor), monotonic in speed, whistle only when fast', () => {
  const w0 = windParams(st({ speed: 0 }), { ...wind });
  assert.ok(w0.gain > 0 && w0.gain < 0.03 && w0.whistleGain === 0);
  let p = w0.gain;
  for (let v = 0.5; v <= 7; v += 0.5) {
    const g = windParams(st({ speed: v }), { ...wind }).gain;
    assert.ok(g >= p);
    p = g;
  }
  assert.ok(p > 10 * w0.gain);
});

test('hull rush: 0 at standstill, monotonic', () => {
  assert.equal(washParams(st({ speed: 0 }), { ...wash }).gain, 0);
  let p = 0;
  for (let v = 0.5; v <= 7; v += 0.5) {
    const g = washParams(st({ speed: v }), { ...wash }).gain;
    assert.ok(g > p);
    p = g;
  }
});

test('lapping: slower in calm water, faster when the boat moves', () => {
  assert.ok(lapRate(0.12, 0) < lapRate(1, 0));
  assert.ok(lapRate(1, 1) > lapRate(1, 0));
  assert.ok(lapRate(1, 1) <= 2 && lapRate(0.12, 0) > 0);
});

test('swell wash is quieter in calm water', () => {
  assert.ok(
    seaParams(st({ calm: 0.12, waveHeight: 0.5 }), { ...sea }).gain <
      seaParams(st({ calm: 1, waveHeight: 0.5 }), { ...sea }).gain,
  );
});
