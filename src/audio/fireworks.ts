/**
 * Fireworks voice: each visual burst plays a small cluster of the CC0 "Single Firework" shell (394174) with per-shell pitch, level and
 * timing, sometimes ending in the "Firework Crackle" (750682), through a shared echo + reverb bus built once.
 * The caller decides WHEN (audio/city.ts from the shared burst schedule; the demo page by hand). The cluster and distance maths live
 * in fireworkmix.ts (pure). Per-burst nodes are created per burst (a handful per minute), never per frame.
 */
import { MAX_SHELLS, MIX, burstCutoff, burstGain, burstPick, newShell } from './fireworkmix.ts';

export interface FireworkPlayer {
  /** Starts one burst: `dist` m away, heard `delay` s from now (flash-to-boom lag included by the caller), `key` picks the variants.
   * (wx, wy, wz) is the burst's world position; at most MAX_VOICES play at once (the quietest is dropped). */
  fire(key: number, dist: number, delay: number, wx: number, wy: number, wz: number): void;
  /** The floating origin moved: re-places every live voice (positions are world coordinates). */
  setOrigin(ox: number, oz: number): void;
  dispose(): void;
}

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
  shellBuf: AudioBuffer,
  crackleBuf: AudioBuffer,
): FireworkPlayer {
  // shared bus: dry + feedback echo + convolver reverb
  const input = ctx.createGain(),
    echo = ctx.createDelay(2),
    fb = ctx.createGain(),
    echoLp = ctx.createBiquadFilter(),
    echoWet = ctx.createGain(),
    verb = ctx.createConvolver(),
    verbWet = ctx.createGain();
  echoLp.type = 'lowpass';
  echoLp.frequency.value = MIX.echoCutoff;
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -6;
  lim.knee.value = 0;
  lim.ratio.value = 20;
  lim.attack.value = 0.002;
  lim.release.value = 0.25;
  lim.connect(out);
  input.connect(lim);
  input.connect(echo);
  echo.connect(echoLp);
  echoLp.connect(fb);
  fb.connect(echo);
  echoLp.connect(echoWet);
  echoWet.connect(lim);
  input.connect(verb);
  verb.connect(verbWet);
  verbWet.connect(lim);
  echo.delayTime.value = MIX.echoDelay;
  fb.gain.value = MIX.echoFb;
  echoWet.gain.value = MIX.echoWet;
  verbWet.gain.value = MIX.reverbWet;
  verb.buffer = impulse(ctx, MIX.reverbSec);
  const shells = Array.from({ length: MAX_SHELLS }, newShell);
  const voices: Voice[] = [],
    ORIGIN: [number, number] = [0, 0];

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
    setOrigin(ox, oz) {
      for (const v of voices) {
        v.pn.positionX.value = v.x - ox;
        v.pn.positionZ.value = v.z - oz;
      }
      ORIGIN[0] = ox;
      ORIGIN[1] = oz;
    },
    fire(key, dist, delay, wx, wy, wz) {
      const gain = burstGain(dist);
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
      const pick = burstPick(key, shells),
        t = ctx.currentTime + Math.max(0, delay);
      // per-burst voice: filter (distance) -> gain -> panner -> shared bus
      const lp = ctx.createBiquadFilter(),
        g = ctx.createGain(),
        pn = ctx.createPanner();
      lp.type = 'lowpass';
      lp.frequency.value = burstCutoff(dist);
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
      const play = (buf: AudioBuffer, at: number, rate: number, level: number): void => {
        const s = ctx.createBufferSource(),
          sg = ctx.createGain();
        s.buffer = buf;
        s.playbackRate.value = rate;
        sg.gain.value = level;
        s.connect(sg);
        sg.connect(lp);
        s.start(at);
        v.srcs.push(s);
        v.end = Math.max(v.end, at + buf.duration / rate + 0.1);
      };
      for (let i = 0; i < pick.n; i++)
        play(shellBuf, t + shells[i]!.dt, shells[i]!.rate, shells[i]!.gain * MIX.shellGain);
      if (pick.crackle) play(crackleBuf, t + pick.crackleAt, pick.crackleRate, MIX.crackleLevel);
    },
    dispose() {
      for (const v of voices) kill(v);
      input.disconnect();
      echoWet.disconnect();
      verbWet.disconnect();
      lim.disconnect();
    },
  };
}
