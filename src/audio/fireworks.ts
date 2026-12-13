/**
 * Fireworks voice: one-shot bursts (launch whistle, boom, crackle tail) through a shared echo + reverb built once.
 * The caller decides WHEN (audio/city.ts from the shared burst schedule; the demo page by hand). Profiles + distance maths live in
 * fireworkmix.ts (pure). Per-burst nodes are created per burst (a handful per minute), never per frame.
 */
import { burstCutoff, burstGain, burstPick, PROFILES, type FireworkProfile, type ProfileId } from './fireworkmix.ts';

export interface FireworkPlayer {
  setProfile(id: ProfileId): void;
  /** Starts one burst: `dist` m away, heard `delay` s from now (flash-to-boom lag included by the caller), `key` picks the variants.
   * (wx, wy, wz) is the burst's world position; at most MAX_VOICES play at once (the quietest is dropped). */
  fire(key: number, dist: number, delay: number, wx: number, wy: number, wz: number): void;
  /** The floating origin moved: re-places every live voice (positions are world coordinates). */
  setOrigin(ox: number, oz: number): void;
  dispose(): void;
}

/** Window starts (s) of the best shells in the CC0 recording (public/assets/audio/sfx/fireworks.m4a), each 2.6 s long. */
const SLICES = [4.1, 5.6, 7.35, 0.8, 17.6, 9.3] as const;
const SLICE_LEN = 2.6;
const MAX_VOICES = 8;
interface Voice {
  end: number;
  g: GainNode;
  lp: BiquadFilterNode;
  pn: PannerNode;
  x: number;
  z: number;
  gainNow: number;
  srcs: AudioScheduledSourceNode[];
}

function noiseBuf(ctx: BaseAudioContext, sec: number): AudioBuffer {
  const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * sec), ctx.sampleRate),
    d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

/** A crackle tail: dense pops that thin out over `sec`. */
function crackleBuf(ctx: BaseAudioContext, sec: number): AudioBuffer {
  const sr = ctx.sampleRate,
    b = ctx.createBuffer(1, Math.floor(sr * sec), sr),
    d = b.getChannelData(0);
  for (let t = 0.05; t < sec;) {
    const at = Math.floor(t * sr),
      a = 0.3 + Math.random() * 0.7;
    const env = 1 - t / sec;
    for (let i = 0; i < 260 && at + i < d.length; i++)
      d[at + i]! += a * env * (Math.random() * 2 - 1) * Math.exp(-i / 40);
    t += (0.012 + Math.random() * 0.09) / (0.4 + env);
  }
  return b;
}

function impulse(ctx: BaseAudioContext, sec: number): AudioBuffer {
  const sr = ctx.sampleRate,
    b = ctx.createBuffer(2, Math.floor(sr * sec), sr);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
  }
  return b;
}

export function createFireworkPlayer(
  ctx: BaseAudioContext,
  out: AudioNode,
  recording: AudioBuffer | null,
  initial: ProfileId,
): FireworkPlayer {
  let p: FireworkProfile = PROFILES[initial];
  // shared bus: dry + feedback echo + convolver reverb
  const input = ctx.createGain(),
    echo = ctx.createDelay(2),
    fb = ctx.createGain(),
    echoLp = ctx.createBiquadFilter(),
    echoWet = ctx.createGain(),
    verb = ctx.createConvolver(),
    verbWet = ctx.createGain();
  echoLp.type = 'lowpass';
  echoLp.frequency.value = 2200;
  input.connect(out);
  input.connect(echo);
  echo.connect(echoLp);
  echoLp.connect(fb);
  fb.connect(echo);
  echoLp.connect(echoWet);
  echoWet.connect(out);
  input.connect(verb);
  verb.connect(verbWet);
  verbWet.connect(out);
  const noise = noiseBuf(ctx, 3),
    crackles = [crackleBuf(ctx, 2.4), crackleBuf(ctx, 2.4), crackleBuf(ctx, 2.4)];
  let irSec = -1;
  const voices: Voice[] = [],
    ORIGIN: [number, number] = [0, 0];

  function setProfile(id: ProfileId): void {
    p = PROFILES[id];
    echo.delayTime.value = p.echoDelay;
    fb.gain.value = p.echoFb;
    echoWet.gain.value = p.echoWet;
    verbWet.gain.value = p.reverbSec > 0 ? p.reverbWet : 0;
    if (p.reverbSec > 0 && p.reverbSec !== irSec) {
      verb.buffer = impulse(ctx, p.reverbSec);
      irSec = p.reverbSec;
    }
  }
  setProfile(initial);

  function env(g: GainNode, t: number, peak: number, attack: number, tau: number): void {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setTargetAtTime(0, t + attack, tau);
  }

  function kill(v: Voice): void {
    const t = ctx.currentTime;
    v.g.gain.cancelScheduledValues(t);
    v.g.gain.setTargetAtTime(0, t, 0.05);
    for (const n of v.srcs) {
      try {
        n.stop(t + 0.3);
      } catch {
        /* not started or already stopped */
      }
    }
    v.end = t + 0.4;
  }

  function reap(): void {
    const t = ctx.currentTime;
    for (let i = voices.length - 1; i >= 0; i--) {
      const v = voices[i]!;
      if (v.end > t) continue;
      v.lp.disconnect();
      v.g.disconnect();
      v.pn.disconnect();
      voices.splice(i, 1);
    }
  }

  return {
    setProfile,
    setOrigin(ox, oz) {
      for (const v of voices) {
        v.pn.positionX.value = v.x - ox;
        v.pn.positionZ.value = v.z - oz;
      }
      ORIGIN[0] = ox;
      ORIGIN[1] = oz;
    },
    fire(key, dist, delay, wx, wy, wz) {
      const gain = burstGain(p, dist);
      if (gain < 0.002) return;
      reap();
      if (voices.length >= MAX_VOICES) {
        let q = voices[0]!;
        for (const v of voices) if (v.gainNow < q.gainNow) q = v;
        if (q.gainNow >= gain) return; // the new one is the quietest: drop it
        kill(q);
        voices.splice(voices.indexOf(q), 1);
        setTimeout(() => {
          q.lp.disconnect();
          q.g.disconnect();
          q.pn.disconnect();
        }, 600);
      }
      const pick = burstPick(p, key, SLICES.length),
        t = ctx.currentTime + Math.max(0, delay);
      // per-burst voice: filter (distance) -> gain -> panner -> shared bus
      const lp = ctx.createBiquadFilter(),
        g = ctx.createGain(),
        pn = ctx.createPanner();
      lp.type = 'lowpass';
      lp.frequency.value = burstCutoff(p, dist);
      lp.Q.value = 0.4;
      g.gain.value = gain;
      pn.panningModel = 'HRTF';
      pn.distanceModel = 'inverse';
      pn.refDistance = 1;
      pn.rolloffFactor = 0; // level comes from burstGain
      pn.positionX.value = wx - ORIGIN[0];
      pn.positionY.value = wy;
      pn.positionZ.value = wz - ORIGIN[1];
      lp.connect(g);
      g.connect(pn);
      pn.connect(input);
      const v: Voice = { end: t, g, lp, pn, x: wx, z: wz, gainNow: gain, srcs: [] };
      voices.push(v);
      if (p.source === 'slice') {
        if (!recording) {
          v.end = 0;
          reap();
          return;
        }
        const s = ctx.createBufferSource(),
          sg = ctx.createGain();
        s.buffer = recording;
        s.playbackRate.value = pick.rate;
        s.connect(sg);
        sg.connect(lp);
        sg.gain.setValueAtTime(0, t);
        sg.gain.linearRampToValueAtTime(1, t + 0.05);
        sg.gain.setValueAtTime(1, t + SLICE_LEN - 0.6);
        sg.gain.linearRampToValueAtTime(0, t + SLICE_LEN);
        s.start(t, SLICES[pick.variant]!, SLICE_LEN + 0.2);
        v.srcs.push(s);
        v.end = t + SLICE_LEN + 0.3;
      } else {
        // boom: a low thump that drops in pitch + a low-passed noise body
        const o = ctx.createOscillator(),
          og = ctx.createGain(),
          n = ctx.createBufferSource(),
          nf = ctx.createBiquadFilter(),
          ng = ctx.createGain();
        o.frequency.setValueAtTime(p.thumpHz * pick.rate * 1.6, t);
        o.frequency.exponentialRampToValueAtTime(p.thumpHz * pick.rate * 0.7, t + 0.5);
        o.connect(og);
        og.connect(lp);
        env(og, t, p.thump, 0.012, p.tau * 0.8);
        n.buffer = noise;
        n.playbackRate.value = pick.rate;
        nf.type = 'lowpass';
        nf.frequency.value = p.noiseHz * pick.rate;
        n.connect(nf);
        nf.connect(ng);
        ng.connect(lp);
        env(ng, t, 0.8, 0.006, p.tau);
        o.start(t);
        n.start(t, Math.random() * 2);
        o.stop(t + p.tau * 8);
        n.stop(t + p.tau * 8);
        v.srcs.push(o, n);
        v.end = t + p.tau * 8;
        if (pick.crackle) {
          const c = ctx.createBufferSource(),
            cg = ctx.createGain(),
            ch = ctx.createBiquadFilter();
          c.buffer = crackles[(key >>> 4) % crackles.length]!;
          c.playbackRate.value = pick.rate;
          ch.type = 'highpass';
          ch.frequency.value = 900;
          c.connect(ch);
          ch.connect(cg);
          cg.connect(lp);
          cg.gain.setValueAtTime(0, t);
          cg.gain.linearRampToValueAtTime(0.55, t + 0.5);
          cg.gain.linearRampToValueAtTime(0, t + p.crackleLen);
          c.start(t + 0.25);
          c.stop(t + 0.25 + p.crackleLen);
          v.srcs.push(c);
          v.end = Math.max(v.end, t + 0.25 + p.crackleLen);
        }
        // whistle: rises up to the burst; skipped when the burst is so close there is no room to ramp (never starts before now)
        const t0 = Math.max(ctx.currentTime, t - 1.8);
        if (p.whistle > 0 && t - t0 > 0.3) {
          const w = ctx.createOscillator(),
            wb = ctx.createBiquadFilter(),
            wg = ctx.createGain();
          w.type = 'sawtooth';
          w.frequency.setValueAtTime(700, t0);
          w.frequency.exponentialRampToValueAtTime(2400, t);
          wb.type = 'bandpass';
          wb.frequency.value = 1800;
          wb.Q.value = 3;
          w.connect(wb);
          wb.connect(wg);
          wg.connect(lp);
          wg.gain.setValueAtTime(0, t0);
          wg.gain.linearRampToValueAtTime(p.whistle, t - 0.1);
          wg.gain.linearRampToValueAtTime(0, t);
          w.start(t0);
          w.stop(t);
          v.srcs.push(w);
        }
      }
    },
    dispose() {
      for (const v of voices) kill(v);
      input.disconnect();
      echoWet.disconnect();
      verbWet.disconnect();
    },
  };
}
