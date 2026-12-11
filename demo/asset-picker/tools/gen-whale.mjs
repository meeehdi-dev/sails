// Procedural whale / dolphin / blow sounds for the asset picker. No deps; needs ffmpeg for mp3.
// Usage: node demo/asset-picker/tools/gen-whale.mjs   (writes candidates/audio/sfx/<cat>/<name>.mp3)
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SR = 44100;
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'candidates', 'audio', 'sfx');
const TAU = Math.PI * 2;

// seeded RNG so reruns give the same files
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);

// ---- filters (RBJ biquads) ----
function biquad(type, f, q) {
  const w = (TAU * f) / SR, a = Math.sin(w) / (2 * q), c = Math.cos(w);
  let b0, b1, b2, a0 = 1 + a, a1 = -2 * c, a2 = 1 - a;
  if (type === 'bp') { b0 = a; b1 = 0; b2 = -a; }
  else if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; }
  else { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; } // hp
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
}
function run(f, x) {
  const y = f.b0 * x + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2;
  f.x2 = f.x1; f.x1 = x; f.y2 = f.y1; f.y1 = y;
  return y;
}
function filterBuf(buf, type, f, q = 0.707, passes = 1) {
  const out = Float32Array.from(buf);
  for (let p = 0; p < passes; p++) { const bq = biquad(type, f, q); for (let i = 0; i < out.length; i++) out[i] = run(bq, out[i]); }
  return out;
}

// ---- 8-line feedback delay network reverb (Hadamard mixing, damped) ----
function reverb(buf, { rt60 = 6, wet = 0.5, damp = 2500, tail = 8 } = {}) {
  const delays = [1031, 1327, 1523, 1801, 2111, 2437, 2749, 3067].map((d) => Math.round(d * 1.6));
  const N = delays.length;
  const lines = delays.map((d) => new Float32Array(d));
  const pos = new Int32Array(N);
  const lp = new Float32Array(N);
  const g = delays.map((d) => Math.pow(10, (-3 * d) / (rt60 * SR)));
  const k = Math.exp((-TAU * damp) / SR);
  const out = new Float32Array(buf.length + Math.round(tail * SR));
  const v = new Float32Array(N);
  for (let i = 0; i < out.length; i++) {
    const x = i < buf.length ? buf[i] : 0;
    for (let n = 0; n < N; n++) v[n] = lines[n][pos[n]];
    // Walsh-Hadamard (N=8), scaled to be energy preserving
    for (let h = 1; h < N; h *= 2)
      for (let a = 0; a < N; a += 2 * h)
        for (let b = a; b < a + h; b++) { const p = v[b], q = v[b + h]; v[b] = p + q; v[b + h] = p - q; }
    let s = 0;
    for (let n = 0; n < N; n++) {
      const fb = (v[n] / Math.sqrt(N)) * g[n];
      lp[n] = fb * (1 - k) + lp[n] * k;
      lines[n][pos[n]] = lp[n] + x * (n % 2 ? 0.5 : -0.5);
      pos[n] = (pos[n] + 1) % delays[n];
      s += lines[n][pos[n]] * (n % 2 ? 1 : -1);
    }
    out[i] = x * (1 - wet) + (s / Math.sqrt(N)) * wet * 1.5;
  }
  return out;
}

// ---- finishing ----
function finish(buf, { fadeIn = 1.2, fadeOut = 3, peakDb = -3 } = {}) {
  let pk = 0;
  for (const x of buf) pk = Math.max(pk, Math.abs(x));
  const gain = Math.pow(10, peakDb / 20) / (pk || 1);
  const out = new Float32Array(buf.length);
  const fi = fadeIn * SR, fo = fadeOut * SR;
  for (let i = 0; i < buf.length; i++) {
    const e = Math.min(1, i / fi) * Math.min(1, (buf.length - i) / fo);
    out[i] = buf[i] * gain * smooth(Math.max(0, e));
  }
  return out;
}
function saveMp3(cat, name, buf) {
  const dir = join(OUT, cat); mkdirSync(dir, { recursive: true });
  const wav = join(dir, name + '.wav'), mp3 = join(dir, name + '.mp3');
  const h = Buffer.alloc(44 + buf.length * 2);
  h.write('RIFF', 0); h.writeUInt32LE(36 + buf.length * 2, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(buf.length * 2, 40);
  for (let i = 0; i < buf.length; i++) h.writeInt16LE(Math.round(Math.max(-1, Math.min(1, buf[i])) * 32767), 44 + i * 2);
  writeFileSync(wav, h);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wav, '-codec:a', 'libmp3lame', '-b:a', '192k', mp3]);
  rmSync(wav);
  console.log('wrote', mp3);
}

// ---- whale voice: harmonic source with pitch contour, FM wobble, formant resonances ----
// contour: [[t, hz], ...] relative seconds; linear-smoothed between points.
function pitchAt(c, t) {
  if (t <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) if (t <= c[i][0]) return lerp(c[i - 1][1], c[i][1], smooth((t - c[i - 1][0]) / (c[i][0] - c[i - 1][0])));
  return c[c.length - 1][1];
}
function whaleUnit(r, { dur, contour, harmonics = 14, fm = 0.004, am = 0.15, rough = 0.0, formant = 700 }) {
  const n = Math.round(dur * SR), out = new Float32Array(n);
  const ph = new Float64Array(harmonics);
  const fmRate = 3 + r() * 5, amRate = 2 + r() * 4;
  let fmPh = r() * TAU, amPh = r() * TAU, nz = 0;
  const bp1 = biquad('bp', formant, 1.2), bp2 = biquad('bp', formant * 2.3, 1.5);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    nz = nz * 0.999 + (r() - 0.5) * 0.02;
    fmPh += (TAU * fmRate) / SR; amPh += (TAU * amRate) / SR;
    const f0 = pitchAt(contour, t) * (1 + fm * Math.sin(fmPh) + rough * nz);
    let s = 0;
    for (let h = 0; h < harmonics; h++) {
      ph[h] += (TAU * f0 * (h + 1)) / SR;
      s += Math.sin(ph[h] + 0.6 * Math.sin(ph[0])) / Math.pow(h + 1, 1.3); // soft FM on harmonics, 1/h^1.3 rolloff
    }
    const env = Math.pow(Math.sin((Math.PI * i) / n), 0.7) * (1 - am + am * Math.sin(amPh));
    const x = s * env;
    out[i] = x * 0.6 + run(bp1, x) * 1.6 + run(bp2, x) * 0.7; // formant-ish emphasis
  }
  return out;
}
function mixAt(dst, src, t0, gain = 1) {
  const o = Math.round(t0 * SR);
  for (let i = 0; i < src.length && o + i < dst.length; i++) dst[o + i] += src[i] * gain;
}

// Whale song: theme of 3-4 unit types, repeated with variation, separated by silences.
function whaleSong(seed, { dur, base, theme, formant, rt60 }) {
  const r = rng(seed), total = Math.round(dur * SR), dry = new Float32Array(total);
  const types = {
    moan: () => { const d = 2.5 + r() * 2, f = base * (0.8 + r() * 0.4); return { dur: d, contour: [[0, f], [d * 0.5, f * 1.1], [d, f * 0.9]], fm: 0.003 }; },
    low: () => { const d = 3.5 + r() * 2.5, f = base * 0.5; return { dur: d, contour: [[0, f * 1.3], [d * 0.4, f], [d, f * 0.8]], fm: 0.006, harmonics: 20 }; },
    up: () => { const d = 2 + r() * 1.5, f = base * 0.9; return { dur: d, contour: [[0, f], [d * 0.7, f * 2.2], [d, f * 2.8]], fm: 0.004 }; },
    down: () => { const d = 1.5 + r() * 1.2, f = base * 2.4; return { dur: d, contour: [[0, f], [d, f * 0.45]], fm: 0.005 }; },
    cry: () => { const d = 1.2 + r(), f = base * 2.2; return { dur: d, contour: [[0, f], [d * 0.3, f * 1.25], [d * 0.6, f * 0.95], [d, f * 1.5]], fm: 0.012, rough: 1.5, harmonics: 10 }; },
  };
  let t = 1.5;
  while (t < dur - 5) {
    for (const name of theme) {
      if (t > dur - 5) break;
      if (r() < 0.12) continue; // occasionally drop a unit
      const spec = types[name]();
      const u = whaleUnit(r, { ...spec, formant: formant * (0.9 + r() * 0.2) });
      mixAt(dry, u, t, 0.35 + r() * 0.2);
      t += spec.dur * (0.75 + r() * 0.2) + 0.3 + r() * 0.8; // slight overlap = legato
    }
    t += 2 + r() * 4; // rest between phrases
  }
  // water: muffle, rumble floor, reverb
  let x = filterBuf(dry, 'lp', 2400, 0.7, 2);
  for (let i = 0; i < x.length; i++) x[i] += (r() - 0.5) * 0.0008;
  x = filterBuf(x, 'hp', 40, 0.7);
  x = reverb(x, { rt60, wet: 0.55, damp: 1800 });
  return finish(filterBuf(x, 'lp', 3200, 0.7), { fadeOut: 4 });
}

// ---- dolphins ----
function whistleRun(seed, { dur, up, hasClicks }) {
  const r = rng(seed), n = Math.round(dur * SR), out = new Float32Array(n);
  const events = [];
  for (let t = 0.4; t < dur - 1.2; t += 1.2 + r() * 1.8) events.push({ t, d: 0.35 + r() * 0.5, up: up === 'mix' ? r() < 0.5 : up, f: 5000 + r() * 3000 });
  for (const e of events) {
    let ph = 0; const m = Math.round(e.d * SR), o = Math.round(e.t * SR);
    for (let i = 0; i < m; i++) {
      const u = i / m, wob = Math.sin(u * TAU * 3) * 0.04;
      const f = e.up ? lerp(e.f, Math.min(15000, e.f * 2.2), u * u) * (1 + wob) : lerp(Math.min(14000, e.f * 1.9), e.f * 0.8, Math.sqrt(u)) * (1 + wob);
      ph += (TAU * f) / SR;
      const env = Math.sin(Math.PI * u) ** 1.5;
      out[o + i] += (Math.sin(ph) + 0.25 * Math.sin(2 * ph)) * env * 0.9;
    }
  }
  if (hasClicks) {
    // click trains: short damped 6-10 kHz pings, accelerating into a buzz
    for (let k = 0; k < 4; k++) {
      let t = 1 + k * (dur / 4.2) + r(), gap = 0.06 + r() * 0.03;
      const f = 6500 + r() * 3500;
      while (gap > 0.004 && t < dur - 0.5) {
        const o = Math.round(t * SR);
        for (let i = 0; i < 260 && o + i < n; i++) out[o + i] += Math.sin((TAU * f * i) / SR) * Math.exp(-i / 60) * 0.12;
        t += gap; gap *= 0.9;
      }
    }
  }
  let x = filterBuf(out, 'hp', 1500, 0.7);
  x = reverb(x, { rt60: 1.6, wet: 0.35, damp: 6000, tail: 2 });
  return finish(filterBuf(x, 'lp', 14000), { fadeIn: 0.2, fadeOut: 1.5 });
}

// ---- whale blow: pressurised burst (filtered noise, fast attack/slow decay) + spray hiss ----
function whaleBlow(seed) {
  const r = rng(seed), n = Math.round(6 * SR), out = new Float32Array(n);
  const noise = new Float32Array(n).map(() => r() * 2 - 1);
  const burst = filterBuf(noise, 'bp', 900, 0.6, 2), hiss = filterBuf(noise, 'hp', 5000, 0.7, 2);
  const lowThump = filterBuf(noise, 'lp', 160, 0.7, 2);
  const t0 = 0.4;
  for (let i = 0; i < n; i++) {
    const t = i / SR - t0;
    if (t < 0) continue;
    const e = (1 - Math.exp(-t * 40)) * Math.exp(-t * 2.6);     // whoosh: fast rise, slow fall
    const spray = (1 - Math.exp(-(t - 0.05) * 15)) * Math.exp(-t * 1.4) * (t > 0.05 ? 1 : 0);
    const inhale = t > 1.9 ? (1 - Math.exp(-(t - 1.9) * 10)) * Math.exp(-(t - 1.9) * 6) * 0.35 : 0; // short inhale
    out[i] = burst[i] * e * 0.9 + lowThump[i] * e * 3 + hiss[i] * spray * 0.12 + burst[i] * inhale;
  }
  const x = reverb(filterBuf(out, 'lp', 7000, 0.7), { rt60: 2.2, wet: 0.2, damp: 4000, tail: 2 });
  return finish(x, { fadeIn: 0.05, fadeOut: 1.5 });
}

// ---- render ----
saveMp3('whale_gen', 'gen_song_deep', whaleSong(11, { dur: 38, base: 90, theme: ['low', 'up', 'moan', 'down'], formant: 420, rt60: 7 }));
saveMp3('whale_gen', 'gen_song_humpback', whaleSong(23, { dur: 34, base: 170, theme: ['moan', 'up', 'cry', 'down', 'moan'], formant: 700, rt60: 5 }));
saveMp3('whale_gen', 'gen_song_haunt', whaleSong(37, { dur: 30, base: 130, theme: ['up', 'low', 'cry', 'up'], formant: 550, rt60: 9 }));
saveMp3('dolphin_gen', 'gen_whistle_up', whistleRun(5, { dur: 9, up: true, hasClicks: true }));
saveMp3('dolphin_gen', 'gen_whistle_down', whistleRun(9, { dur: 10, up: false, hasClicks: true }));
saveMp3('whale_blow_gen', 'gen_blow', whaleBlow(3));
