/**
 * Weather audio on the engine's buses: rain beds (canvas / deck / glass) and drizzle on water (stereo, non-spatial,
 * ambience bus), drips that follow `wet` once the rain stops, and distant thunder (sfx bus) timed to the visual flash.
 *
 * Contract: `update(dt, worldSec, seed, w, ...)` every frame (no allocations; gains are scheduled at 10 Hz). Does nothing
 * until the audio context runs. Beds load lazily the first time they are needed. Positions are LOCAL (listener space).
 */
import { catalog } from '../assets/catalog.ts';
import type { Weather } from '../sky/weather.ts';
import { flashAt, makeFlash } from '../sky/flash.ts';
import type { AudioEngine } from './engine.ts';
import {
  makeWeatherGains,
  sailNear,
  thunderDelay,
  thunderMix,
  weatherGains,
  type ThunderMix,
  type WeatherMixIn,
} from './mix.ts';

type Graph = NonNullable<ReturnType<AudioEngine['graph']>>;
const TICK = 0.1,
  TC = 1.5, // gain smoothing (s); the weather itself crossfades over 60 s
  SLOTS = 4,
  FLASH_ON = 0.02,
  PAN_DIST = 600, // m: panner placement (bearing only; the loudness comes from thunderMix)
  THUNDER_GAIN = 0.7,
  DRIP_GAIN = 0.35;

/** src -> lp -> env -> pan -> out; everything disconnects when the source ends. */
function route(src: AudioBufferSourceNode, lp: AudioNode, env: AudioNode, pan: AudioNode, out: AudioNode): void {
  src.connect(lp);
  lp.connect(env);
  env.connect(pan);
  pan.connect(out);
  src.onended = () => {
    src.disconnect();
    lp.disconnect();
    env.disconnect();
    pan.disconnect();
  };
}

const names = (cat: string): string[] => Object.keys(catalog.audio).filter((k) => catalog.audio[k]!.category === cat);
const BEDS = [
  ['canvas', 'rain-canvas'],
  ['deck', 'rain-deck'],
  ['glass', 'rain-glass'],
  ['drizzle', 'drizzle-water'],
] as const;
type BedKey = (typeof BEDS)[number][0];

interface Bed {
  gain: GainNode | null;
  /** Loading or failed: never retried. */
  loading: boolean;
}
interface Pending {
  t: number; // seconds until it is heard
  az: number;
  dist: number;
  live: boolean;
}

export interface WeatherAudio {
  /** Call after the audio context exists. Idempotent. */
  start(): void;
  update(
    dt: number,
    worldSec: number,
    seed: number,
    w: Weather,
    night: number,
    quiet: boolean,
    /** Local camera and boat positions (the camera sits behind the boat; canvas dominates near the sail). */
    cx: number,
    cz: number,
    bx: number,
    bz: number,
    /** 0..1: inside the cabin (the pause menu). */
    roof?: number,
  ): void;
}

export function createWeatherAudio(audio: AudioEngine, rng: () => number = Math.random): WeatherAudio {
  const fl = makeFlash(),
    gains = makeWeatherGains(),
    tm: ThunderMix = { gain: 1, lp: 0, attack: 0 },
    mixIn: WeatherMixIn = { rain: 0, drizzle: 0, wet: 0, night: 0, near: 0, quiet: false };
  const beds: Record<BedKey, Bed> = {
    canvas: { gain: null, loading: false },
    deck: { gain: null, loading: false },
    glass: { gain: null, loading: false },
    drizzle: { gain: null, loading: false },
  };
  const pend: Pending[] = Array.from({ length: SLOTS }, () => ({ t: 0, az: 0, dist: 0, live: false }));
  const thunders = names('thunder'),
    drips = names('drip');
  let g: Graph | null = null,
    dripBuf: AudioBuffer | null = null,
    thunderBufs: AudioBuffer[] | null = null, // loaded once, kept
    thunderLoading = false,
    dripLoading = false,
    acc = 0,
    dripT = 1,
    lastId = -1,
    seen = false;

  const loadBuf = async (n: string): Promise<AudioBuffer | null> => {
    const e = catalog.audio[n];
    if (!e) return null;
    try {
      return await audio.loadBuffer(e.url);
    } catch (err) {
      console.warn('weather audio: failed to load', n, err);
      return null;
    }
  };

  async function startBed(key: BedKey, name: string): Promise<void> {
    const b = beds[key];
    if (b.gain || b.loading || !g) return;
    b.loading = true;
    try {
      const buf = await loadBuf(name);
      if (!buf || !g) return; // stays `loading`: a failed bed is not retried every tick
      const c = g.ctx,
        gn = c.createGain();
      gn.gain.value = 0;
      const src = c.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.connect(gn);
      gn.connect(g.ambience);
      src.start(0, rng() * buf.duration);
      b.gain = gn;
      b.loading = false;
    } catch (err) {
      console.warn('weather audio: bed failed', name, err);
    }
  }

  function thunder(p: Pending, strength: number, quiet: boolean, cx: number, cz: number): void {
    if (!thunderBufs?.length || !g) return;
    const buf = thunderBufs[Math.floor(rng() * thunderBufs.length)]!;
    const c = g.ctx,
      t = c.currentTime,
      dur = buf.duration;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.9 + rng() * 0.2;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    thunderMix(p.dist, tm);
    lp.frequency.value = tm.lp * (0.9 + rng() * 0.2);
    const env = c.createGain(),
      peak = THUNDER_GAIN * tm.gain * (0.4 + 0.6 * strength) * (quiet ? 0.6 : 1) * 0.5; // 0.5: the files sit ~6 dB over the reference
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(peak, t + tm.attack);
    env.gain.setTargetAtTime(0, t + dur * 0.6, dur * 0.12);
    const pan = c.createPanner();
    pan.panningModel = 'HRTF';
    pan.distanceModel = 'inverse';
    pan.refDistance = PAN_DIST;
    pan.rolloffFactor = 0;
    // same bearing convention as the sky shader: atan(x, z)
    pan.positionX.value = cx + Math.sin(p.az) * PAN_DIST;
    pan.positionY.value = 30;
    pan.positionZ.value = cz + Math.cos(p.az) * PAN_DIST;
    route(src, lp, env, pan, g.sfx);
    src.start(t);
  }

  function drip(bx: number, bz: number): void {
    if (!dripBuf || !g) return;
    const c = g.ctx,
      src = c.createBufferSource(),
      env = c.createGain(),
      pan = c.createPanner();
    src.buffer = dripBuf;
    src.playbackRate.value = 0.8 + rng() * 0.5;
    env.gain.value = DRIP_GAIN * (0.4 + rng() * 0.6);
    pan.panningModel = 'HRTF';
    pan.distanceModel = 'inverse';
    pan.refDistance = 3;
    pan.positionX.value = bx + (rng() - 0.5) * 5;
    pan.positionY.value = 0.5 + rng() * 2;
    pan.positionZ.value = bz + (rng() - 0.5) * 5;
    src.connect(env);
    env.connect(pan);
    pan.connect(g.sfx);
    src.onended = () => {
      src.disconnect();
      env.disconnect();
      pan.disconnect();
    };
    src.start();
  }

  return {
    start() {
      g = audio.graph();
    },
    update(dt, worldSec, seed, w, night, quiet, cx, cz, bx, bz, roof = 0) {
      if (!g || g.ctx.state !== 'running') return;
      // flash edge -> thunder after a light-speed-like delay (the flash is computed exactly as the sky does)
      flashAt(worldSec, seed, w.thunder, fl);
      if (w.thunder > 0.01 && !thunderLoading && thunders.length) {
        thunderLoading = true;
        void Promise.all(thunders.map(loadBuf)).then((bs) => {
          thunderBufs = bs.filter((b): b is AudioBuffer => b !== null);
        });
      }
      if (!seen) {
        seen = true;
        lastId = fl.id; // a strike already in progress at boot is not announced
      } else if (fl.id >= 0 && fl.id !== lastId && fl.level > FLASH_ON && thunders.length) {
        lastId = fl.id; // one thunder per strike
        const p = pend.find((x) => !x.live);
        if (p) {
          p.live = true;
          p.az = fl.az;
          p.dist = fl.dist;
          p.t = thunderDelay(fl.dist);
        }
      }
      for (const p of pend) {
        if (!p.live) continue;
        p.t -= dt;
        if (p.t > 0) continue;
        p.live = false;
        thunder(p, w.thunder, quiet, cx, cz);
      }
      // drips: random gaps scaled by the rate
      const rate = gains.dripRate;
      dripT -= dt;
      if (rate < 0.02) dripT = Math.max(dripT, 0.5);
      else if (dripT <= 0) {
        drip(bx, bz);
        dripT = (0.4 + rng() * 1.2) / rate;
      }
      acc += dt;
      if (acc < TICK) return;
      acc = 0;
      mixIn.rain = w.rain;
      mixIn.drizzle = w.drizzle;
      mixIn.wet = w.wet;
      mixIn.night = night;
      mixIn.quiet = quiet;
      mixIn.roof = roof;
      mixIn.near = sailNear(Math.hypot(cx - bx, cz - bz));
      weatherGains(mixIn, gains);
      const t = g.ctx.currentTime;
      for (const [key, name] of BEDS) {
        const b = beds[key];
        const target = gains[key];
        if (!b.gain) {
          if (target > 0.001) void startBed(key, name);
        } else b.gain.gain.setTargetAtTime(target, t, TC);
      }
      if (!dripBuf && !dripLoading && drips.length && w.wet > 0.05) {
        dripLoading = true;
        void loadBuf(drips[0]!).then((b) => {
          dripBuf = b;
        });
      }
    },
  };
}
