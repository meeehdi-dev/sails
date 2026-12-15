/**
 * Sample-based ambience + one-shots on top of the engine's graph (src/audio/engine.ts `graph()`).
 *
 * Contract: `start()` once after the first user gesture (lazy loads: beds first, then the rest; never throws).
 * `update(dt, boat, night, ox, oz)` every playing frame (no allocations; params are scheduled at 10 Hz); returns nothing, read `quiet`.
 * `onWildlife(e)` copies the (reused) event into a ring buffer; it is played on the next update.
 * All positions are LOCAL (world - origin), the same space as the listener.
 */
import { catalog } from '../assets/catalog.ts';
import { MAX_SPEED, type BoatState } from '../boat/physics.ts';
import type { WildlifeEvent } from '../wildlife/wildlife.ts';
import type { NearestIsland } from '../world/state.ts';
import type { AudioEngine } from './engine.ts';
import { makeNoiseBuffer } from './layers.ts';
import {
  QUIET_GAIN,
  beachGain,
  createFlutter,
  createQuiet,
  createSplashes,
  createTriggers,
  crossfade,
  lifeGain,
  makeTriggerOut,
  shoreGain,
  type Pair,
} from './mix.ts';

type Graph = NonNullable<ReturnType<AudioEngine['graph']>>;

/** Integrated loudness (LUFS) of the shipped one-shots, measured with ffmpeg ebur128: used to level them against REF_LUFS. */
const LUFS: Readonly<Record<string, number>> = {
  'fish-jump': -20.4,
  'sail-flap-1': -20,
  'sail-flap-2-1': -30.9,
  'sail-flap-2-2': -35.3,
  'sail-flap-2-3': -32.8,
  'sail-flap-2-4': -30.4,
  'sail-flap-3-1': -26.9,
  'sail-flap-3-2': -30.2,
  'sail-flap-3-3': -26.4,
  'rope-creak-a-1': -25,
  'rope-creak-a-2': -29.5,
  'rope-creak-a-3': -29.1,
  'rope-creak-b-1': -29.7,
  'rope-creak-b-2': -28.1,
  'rope-creak-b-3': -26.6,
  'rope-creak-b-4': -30.8,
  'rope-creak-c': -33.7,
  seagull: -20.1,
  'splash-big': -20.2,
  'splash-small-1': -28.1,
  'splash-small-2': -23.6,
  'whale-1': -19.1,
  'whale-2': -20,
};
const REF_LUFS = -26,
  MAX_COMP = 4;

/** Max gains (before the bus): the bed loops are ~-28 LUFS; these were trimmed ~7 dB after the beaches proved too loud. */
export const BEACH_GAIN = 0.7,
  SHORE_GAIN = 0.5,
  LIFE_GAIN = 1.4;
const BASE = {
  rope: 0.5,
  flap: 0.7,
  flutter: 0.35,
  small: 0.7,
  big: 0.9,
  gull: 0.45,
  fish: 0.5,
  whale: 0.9,
  splash: 0.5,
  drop: 1.4,
} as const;
/** Beach loops (the sea-*\/night-* recordings are beach recordings): emitters spread along the shoreline arc around the nearest shore point. */
const BEACH_OFFSETS = [-60, 0, 60]; // metres along the shore from the nearest point
const BEACH_EM_GAIN = 0.6; // 3 decorrelated sources at 0.6
const BEACH_Y = 0.5;
/** Bow splash / sail flutter placement (m): bow ahead of the centre, side jitter, mast height. */
/** Boat splash samples, picked by ear (demo/splash-picker): the swirl for light splashes, the close-up splash for big ones. splash-big (a dive) is not a boat sound. */
const SPLASH_LIGHT = 'splash-small-2',
  SPLASH_HEAVY = 'splash-small-1',
  /** Landing level (0..1) from which it sounds big. */
  BIG_DROP = 0.35;
const BOW = 2.2,
  BOW_SIDE = 0.8,
  SAIL_Y = 3.5;
/** Soft flutter uses only the cotton (2-x) and rigging (3-x) flap samples; the loud parachute one is for luffing. */
const SOFT_FLAP = /^sail-flap-[23]-/;
const TICK = 0.1,
  DAY_SECONDS = 240,
  BED_FADE = 8;
const RING = 16;
const EV = [
  'fishJump',
  'splash',
  'dolphinJump',
  'dolphinBreath',
  'gullCall',
  'whaleBlow',
  'whaleSong',
  'whaleSighted',
] as const;

/** `mix[i]` feeds beach emitter i. */
interface Slot {
  names: string[];
  cur: Bed | null;
  idx: number;
  mix: GainNode[];
  loading: boolean;
}
interface Bed {
  srcs: AudioBufferSourceNode[];
  fades: GainNode[];
}
interface Pan {
  p: PannerNode;
  g: GainNode;
  src: AudioBufferSourceNode;
}

const entries = (category: string): string[] =>
  Object.keys(catalog.audio).filter((k) => catalog.audio[k]!.category === category);
const pick = <T>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)]!;
const comp = (name: string): number =>
  Math.min(MAX_COMP, 10 ** ((REF_LUFS - (LUFS[name] ?? REF_LUFS)) / 20)) * (catalog.audio[name]?.gain ?? 1);

function setPos(p: PannerNode, x: number, y: number, z: number, t: number, tc: number): void {
  if (p.positionX) {
    p.positionX.setTargetAtTime(x, t, tc);
    p.positionY.setTargetAtTime(y, t, tc);
    p.positionZ.setTargetAtTime(z, t, tc);
  } else p.setPosition(x, y, z);
}

export interface Ambience {
  start(): void;
  /** `drop` = 0..1 bow landing after falling off a wave (0 = none). */
  update(dt: number, boat: BoatState, night: number, ox: number, oz: number, drop?: number): void;
  onWildlife(e: WildlifeEvent): void;
  /** In a quiet moment (also tells the music director). */
  readonly quiet: boolean;
}

export function createAmbience(
  audio: AudioEngine,
  nearest: (x: number, z: number, out: NearestIsland, except?: NearestIsland) => boolean,
  rng: () => number = Math.random,
): Ambience {
  const quietSched = createQuiet(rng),
    triggers = createTriggers(rng),
    trig = makeTriggerOut(),
    splashes = createSplashes(rng),
    flutter = createFlutter(rng);
  const mkNear = (): NearestIsland => ({
    dist: 0,
    shoreX: 0,
    shoreZ: 0,
    centerX: 0,
    centerZ: 0,
    radius: 0,
    hasTrees: false,
    treesX: 0,
    treesZ: 0,
  });
  const cross: Pair = { a: 1, b: 0 },
    near = mkNear(),
    near2 = mkNear();
  const bufs = new Map<string, AudioBuffer>();
  const day: Slot = { names: entries('sea_ambience'), cur: null, idx: 0, mix: [], loading: false };
  const night: Slot = { names: entries('night_ambience'), cur: null, idx: 0, mix: [], loading: false };
  const shoreNames = entries('shore_waves'),
    birdNames = entries('birds_day'),
    cicadaNames = entries('cicadas_night');
  const oneShots = ['sail_flap', 'rope_creak', 'splash_small', 'seagull', 'fish_jump', 'whale'];

  let g: Graph | null = null,
    started = false,
    shore: Pan | null = null,
    shore2: Pan | null = null,
    birds: Pan | null = null,
    cicadas: Pan | null = null;
  let wet: GainNode | null = null,
    noise: AudioBuffer | null = null;
  const emP: PannerNode[] = [];
  // centre of the island each slot last played (NaN: empty)
  let last0X = NaN,
    last0Z = NaN,
    last1X = NaN,
    last1Z = NaN;
  let acc = 0,
    sinceRot = 0,
    wasQuiet = false;
  // ring buffer of wildlife events (world coordinates)
  const rType = new Int8Array(RING),
    rX = new Float64Array(RING),
    rY = new Float64Array(RING),
    rZ = new Float64Array(RING),
    rS = new Float64Array(RING);
  let rHead = 0,
    rTail = 0;

  const load = async (name: string): Promise<AudioBuffer | null> => {
    const have = bufs.get(name);
    if (have) return have;
    const e = catalog.audio[name];
    if (!e) return null;
    try {
      const b = await audio.loadBuffer(e.url);
      bufs.set(name, b);
      return b;
    } catch (err) {
      console.warn('ambience: failed to load', name, err);
      return null;
    }
  };
  const loadFresh = async (name: string): Promise<AudioBuffer | null> => {
    const e = catalog.audio[name];
    if (!e) return null;
    try {
      return await audio.loadBuffer(e.url);
    } catch (err) {
      console.warn('ambience: failed to load', name, err);
      return null;
    }
  };

  function loopInto(buf: AudioBuffer, dests: readonly GainNode[], fadeIn: number): Bed {
    const c = g!.ctx,
      bed: Bed = { srcs: [], fades: [] };
    for (const dest of dests) {
      // one source per emitter, each at its own offset: they decorrelate
      const fade = c.createGain();
      fade.gain.value = 0;
      fade.gain.setTargetAtTime(1, c.currentTime, fadeIn / 3);
      const src = c.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.connect(fade);
      fade.connect(dest);
      src.start(0, ((bed.srcs.length + Math.random()) / dests.length) * buf.duration);
      bed.srcs.push(src);
      bed.fades.push(fade);
    }
    return bed;
  }

  function stopBed(b: Bed): void {
    const c = g!.ctx;
    b.srcs.forEach((src, i) => {
      const fade = b.fades[i]!;
      fade.gain.setTargetAtTime(0, c.currentTime, BED_FADE / 3);
      src.stop(c.currentTime + BED_FADE + 1);
      src.onended = () => {
        src.disconnect();
        fade.disconnect();
      };
    });
  }

  function panLoop(buf: AudioBuffer): Pan {
    const c = g!.ctx;
    const gain = c.createGain();
    gain.gain.value = 0;
    const p = c.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = 1;
    p.rolloffFactor = 0; // we drive the gain
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(gain);
    gain.connect(p);
    p.connect(g!.ambience);
    src.start(0, Math.random() * buf.duration);
    return { p, g: gain, src };
  }

  async function swapBed(slot: Slot): Promise<void> {
    if (slot.loading) return;
    slot.loading = true;
    try {
      slot.idx = (slot.idx + 1) % slot.names.length;
      const buf = await loadFresh(slot.names[slot.idx]!); // not cached: only the playing one stays decoded
      if (!buf || !g || !slot.mix.length) return;
      const old = slot.cur;
      slot.cur = loopInto(buf, slot.mix, BED_FADE);
      if (old) stopBed(old);
    } finally {
      slot.loading = false;
    }
  }

  async function boot(): Promise<void> {
    // beds first
    for (const s of [day, night]) {
      if (!s.names.length) continue;
      s.idx = Math.floor(rng() * s.names.length) - 1; // swapBed advances first
      s.idx = (s.idx + s.names.length) % s.names.length;
      await swapBed(s);
    }
    for (const [names, set] of [
      [shoreNames, 'shore'],
      [birdNames, 'birds'],
      [cicadaNames, 'cicadas'],
    ] as const) {
      if (!names.length) continue;
      const buf = await loadFresh(pick(names));
      if (!buf || !g) continue;
      if (set === 'shore') {
        shore = panLoop(buf);
        shore2 = panLoop(buf);
      } else if (set === 'birds') birds = panLoop(buf);
      else cicadas = panLoop(buf);
    }
    for (const cat of oneShots) for (const n of entries(cat)) await load(n);
  }

  function init(c: AudioContext): Graph {
    const gr = g!;
    for (let i = 0; i < BEACH_OFFSETS.length * 2; i++) {
      const p = c.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = 30;
      p.rolloffFactor = 0; // gain is driven by beachGain
      p.channelCount = 1;
      p.channelCountMode = 'explicit'; // explicit mono downmix of the stereo bed
      p.connect(gr.ambience);
      for (const s of [day, night]) {
        const m = c.createGain();
        m.gain.value = 0;
        m.connect(p);
        s.mix.push(m);
      }
      emP.push(p);
    }
    noise = makeNoiseBuffer(c, 3, 'pink');
    // Reverb-ish tail: exponentially decaying, softly low-passed noise (a "water" send), 3.5 s.
    const len = Math.floor(c.sampleRate * 3.5),
      ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        lp += 0.35 * (Math.random() * 2 - 1 - lp);
        d[i] = lp * Math.exp(-(i / c.sampleRate) * 1.8) * 1.4;
      }
    }
    const conv = c.createConvolver();
    conv.buffer = ir;
    wet = c.createGain();
    wet.gain.value = 1;
    wet.connect(conv);
    conv.connect(gr.sfx);
    return gr;
  }

  interface ShotOpts {
    gain: number;
    rate?: number;
    x?: number;
    y?: number;
    z?: number;
    ref?: number;
    roll?: number;
    lp?: number;
    wet?: number;
    offset?: number;
    dur?: number;
  }
  /** Fire-and-forget one-shot with optional pan/low-pass/reverb send/trim; every node is disconnected on end. */
  function shot(buf: AudioBuffer, o: ShotOpts): void {
    const gr = g!,
      c = gr.ctx,
      t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = o.rate ?? 1;
    const env = c.createGain();
    env.gain.value = o.gain;
    src.connect(env);
    const nodes: AudioNode[] = [env];
    let out: AudioNode = env;
    if (o.lp) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.lp;
      out.connect(f);
      out = f;
      nodes.push(f);
    }
    if (o.x !== undefined) {
      const p = c.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = o.ref ?? 5;
      p.rolloffFactor = o.roll ?? 1;
      setPos(p, o.x, o.y ?? 0, o.z ?? 0, t, 0);
      out.connect(p);
      out = p;
      nodes.push(p);
    }
    out.connect(gr.sfx);
    if (o.wet && wet) {
      const s = c.createGain();
      s.gain.value = o.wet;
      out.connect(s);
      s.connect(wet);
      nodes.push(s);
    }
    if (o.dur) {
      // trimmed segment: short attack and release
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(o.gain, t + 0.06);
      env.gain.setValueAtTime(o.gain, t + Math.max(0.07, o.dur - 0.5));
      env.gain.linearRampToValueAtTime(0, t + o.dur);
      src.start(t, o.offset ?? 0, o.dur);
    } else src.start(t);
    src.onended = () => {
      src.disconnect();
      for (const n of nodes) n.disconnect();
    };
  }

  /** One named sample (skipped until loaded). */
  const playOne = (n: string, base: number, lvl: number, o: Omit<ShotOpts, 'gain'> = {}): void => {
    const b = bufs.get(n);
    if (b) shot(b, { ...o, gain: base * comp(n) * lvl, rate: (o.rate ?? 1) * (0.95 + rng() * 0.1) });
  };
  /** A random loaded sample of the category. */
  const play = (cat: string, base: number, lvl: number, o: Omit<ShotOpts, 'gain'> = {}): void => {
    const names = entries(cat).filter((n) => bufs.has(n));
    if (names.length) playOne(pick(names), base, lvl, o);
  };

  /** Like play(), but only the soft cotton/rigging flap samples. */
  const soft = (cat: string, lvl: number, o: Omit<ShotOpts, 'gain'>): void => {
    const names = entries(cat).filter((n) => bufs.has(n) && SOFT_FLAP.test(n));
    if (!names.length) return;
    const n = pick(names);
    shot(bufs.get(n)!, { ...o, gain: BASE.flap * comp(n) * lvl, rate: 0.95 + rng() * 0.1 });
  };

  /** Procedural noise puff: band-passed, enveloped. */
  function puff(
    x: number,
    y: number,
    z: number,
    f0: number,
    f1: number,
    q: number,
    peak: number,
    attack: number,
    dur: number,
    ref: number,
    roll: number,
  ): void {
    if (!noise) return;
    const gr = g!,
      c = gr.ctx,
      t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const env = c.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(peak, t + attack);
    env.gain.setTargetAtTime(0, t + attack, dur / 4);
    const p = c.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.rolloffFactor = roll;
    setPos(p, x, y, z, t, 0);
    src.connect(f);
    f.connect(env);
    env.connect(p);
    p.connect(gr.sfx);
    if (wet) {
      const s = c.createGain();
      s.gain.value = 0.25;
      p.connect(s);
      s.connect(wet);
      src.addEventListener('ended', () => s.disconnect());
    }
    src.onended = () => {
      src.disconnect();
      f.disconnect();
      env.disconnect();
      p.disconnect();
    };
    src.start(t, rng() * 2, dur * 1.5);
    src.stop(t + dur * 1.5);
  }

  /** Gentle dolphin whistle: a short FM-ed sine glide. */
  function whistle(x: number, y: number, z: number): void {
    const gr = g!,
      c = gr.ctx,
      t = c.currentTime,
      dur = 0.5 + rng() * 0.2,
      f = 2000 + rng() * 600;
    const osc = c.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f, t);
    osc.frequency.exponentialRampToValueAtTime(f * 1.7, t + dur * 0.45);
    osc.frequency.exponentialRampToValueAtTime(f * 1.2, t + dur);
    const mod = c.createOscillator();
    mod.frequency.value = 28;
    const md = c.createGain();
    md.gain.value = 140;
    mod.connect(md);
    md.connect(osc.frequency);
    const env = c.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.045, t + 0.08);
    env.gain.linearRampToValueAtTime(0, t + dur);
    const p = c.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = 12;
    p.rolloffFactor = 1;
    setPos(p, x, y, z, t, 0);
    osc.connect(env);
    env.connect(p);
    p.connect(gr.sfx);
    osc.onended = () => {
      osc.disconnect();
      mod.disconnect();
      md.disconnect();
      env.disconnect();
      p.disconnect();
    };
    osc.start(t);
    mod.start(t);
    osc.stop(t + dur + 0.05);
    mod.stop(t + dur + 0.05);
  }

  function event(type: number, wx: number, wy: number, wz: number, size: number, ox: number, oz: number): void {
    const x = wx - ox,
      z = wz - oz,
      y = wy,
      s = Math.min(1, Math.max(0.2, size));
    switch (EV[type]) {
      case 'gullCall':
        play('seagull', BASE.gull, 1, { x, y, z, ref: 25, roll: 0.9, rate: 0.9 + rng() * 0.25 });
        break;
      case 'fishJump': {
        const names = entries('fish_jump').filter((n) => bufs.has(n));
        if (!names.length) break;
        const n = names[0]!,
          b = bufs.get(n)!,
          dur = 2.2;
        shot(b, {
          gain: BASE.fish * comp(n) * (0.5 + s),
          x,
          y,
          z,
          ref: 6,
          roll: 1.2,
          rate: 0.95 + rng() * 0.1,
          offset: rng() * Math.max(0, b.duration - dur),
          dur,
        });
        break;
      }
      case 'splash':
        play('splash_small', BASE.small, 0.3 + 0.7 * s, { x, y, z, ref: 6, roll: 1.2 });
        break;
      case 'dolphinJump':
        whistle(x, y, z);
        play('splash_small', BASE.small, 0.9, { x, y, z, ref: 8, roll: 1 });
        break;
      case 'dolphinBreath':
        puff(x, y, z, 1800, 900, 0.9, 0.45, 0.04, 0.45, 8, 1.1);
        break;
      case 'whaleBlow':
        puff(x, y, z, 1100, 350, 0.6, 1.1, 0.14, 2.2, 30, 0.8);
        break;
      case 'whaleSong':
        play('whale', BASE.whale, 1, { x, y, z, ref: 60, roll: 0.55, lp: 2200, wet: 0.7 });
        break;
      default:
        break;
    }
  }

  /** Slot k drives beach emitters [k*N, (k+1)*N) and shore loop k. */
  function place(
    k: number,
    on: boolean,
    n: NearestIsland,
    sh: Pan | null,
    t: number,
    q: number,
    ox: number,
    oz: number,
  ): void {
    const bg = on ? beachGain(n.dist) : 0;
    if (on) {
      // shoreline tangent: perpendicular to centre -> shore
      let nx = n.shoreX - n.centerX,
        nz = n.shoreZ - n.centerZ;
      const l = Math.hypot(nx, nz) || 1;
      nx /= l;
      nz /= l;
      for (let i = 0; i < BEACH_OFFSETS.length; i++) {
        // arc: points on the circle of the island around the shore point
        const ang = BEACH_OFFSETS[i]! / Math.max(n.radius, 20),
          c = Math.cos(ang),
          sn = Math.sin(ang);
        const dx = (nx * c - nz * sn) * n.radius,
          dz = (nz * c + nx * sn) * n.radius;
        setPos(emP[k * BEACH_OFFSETS.length + i]!, n.centerX + dx - ox, BEACH_Y, n.centerZ + dz - oz, t, 0.05);
      }
    }
    for (let i = k * BEACH_OFFSETS.length; i < (k + 1) * BEACH_OFFSETS.length; i++) {
      day.mix[i]!.gain.setTargetAtTime(BEACH_GAIN * BEACH_EM_GAIN * bg * cross.a * q, t, 1.2);
      night.mix[i]!.gain.setTargetAtTime(BEACH_GAIN * BEACH_EM_GAIN * bg * cross.b * q, t, 1.2);
    }
    if (sh) {
      sh.g.gain.setTargetAtTime(SHORE_GAIN * (on ? shoreGain(n.dist) : 0), t, 0.5);
      if (on) setPos(sh.p, n.shoreX - ox, 0, n.shoreZ - oz, t, 0.05);
    }
  }

  function tick(boat: BoatState, nightF: number, ox: number, oz: number, quiet: boolean): void {
    const c = g!.ctx,
      t = c.currentTime;
    crossfade(nightF, cross);
    const q = quiet ? QUIET_GAIN : 1;
    const isl = nearest(boat.x, boat.z, near);
    // keep slots sticky to islands: swap when the nearest/second order flips
    const isl2 = isl && nearest(boat.x, boat.z, near2, near);
    let s0 = near,
      s1 = near2,
      on0 = isl,
      on1 = isl2;
    if (
      (isl && near.centerX === last1X && near.centerZ === last1Z) ||
      (isl2 && near2.centerX === last0X && near2.centerZ === last0Z)
    ) {
      s0 = near2;
      s1 = near;
      on0 = isl2;
      on1 = isl;
    }
    last0X = on0 ? s0.centerX : NaN;
    last0Z = on0 ? s0.centerZ : NaN;
    last1X = on1 ? s1.centerX : NaN;
    last1Z = on1 ? s1.centerZ : NaN;
    place(0, on0, s0, shore, t, q, ox, oz);
    place(1, on1, s1, shore2, t, q, ox, oz);
    const lg = isl ? lifeGain(near.dist, near.hasTrees) : 0;
    if (birds) {
      birds.g.gain.setTargetAtTime(LIFE_GAIN * lg * cross.a, t, 1);
      if (isl) setPos(birds.p, near.treesX - ox, 8, near.treesZ - oz, t, 0.05);
    }
    if (cicadas) {
      cicadas.g.gain.setTargetAtTime(LIFE_GAIN * lg * cross.b, t, 1);
      if (isl) setPos(cicadas.p, near.treesX - ox, 6, near.treesZ - oz, t, 0.05);
    }
  }

  return {
    get quiet() {
      return wasQuiet;
    },
    start() {
      const gr = audio.graph(); // after unlock(): the context exists
      if (started || !gr) return;
      started = true;
      g = gr;
      init(gr.ctx);
      void boot().catch((e) => console.warn('ambience: boot failed', e));
    },
    onWildlife(e) {
      const i = EV.indexOf(e.type as (typeof EV)[number]);
      if (i < 0 || e.type === 'whaleSighted' || rHead - rTail >= RING) return;
      const k = rHead++ % RING;
      rType[k] = i;
      rX[k] = e.x;
      rY[k] = e.y;
      rZ[k] = e.z;
      rS[k] = e.size;
    },
    update(dt, boat, nightF, ox, oz, drop = 0) {
      const quiet = quietSched.update(dt);
      wasQuiet = quiet;
      const gr = audio.graph();
      if (!gr || gr.ctx.state !== 'running') {
        rTail = rHead;
        return;
      } // nothing audible yet: drop events
      if (!g) return;
      // one-shots from the boat
      triggers.step(dt, boat, quiet, trig);
      const bx = boat.x - ox,
        bz = boat.z - oz;
      const sp = Math.min(1, Math.abs(boat.speed) / MAX_SPEED),
        fx = -Math.sin(boat.yaw),
        fz = -Math.cos(boat.yaw);
      const sl = splashes.step(dt, sp, boat.pitchV, quiet);
      if (sl > 0) {
        // bow, slightly to a random side
        const side = (rng() - 0.5) * 2 * BOW_SIDE;
        playOne(SPLASH_LIGHT, BASE.splash, sl, {
          x: bx + fx * BOW - fz * side,
          y: 0,
          z: bz + fz * BOW + fx * side,
          ref: 4,
          rate: 0.85 + rng() * 0.3,
        });
      }
      if (drop > 0)
        // the boat's own landing: plays even in quiet moments; light falls sound smaller (higher pitch)
        playOne(drop >= BIG_DROP ? SPLASH_HEAVY : SPLASH_LIGHT, BASE.drop, 0.15 + 0.85 * Math.sqrt(drop), {
          x: bx + fx * BOW,
          y: 0,
          z: bz + fz * BOW,
          ref: 8, // the camera sits ~6-10 m back: keep it present
          rate: (1.25 - 0.3 * drop) * (0.85 + rng() * 0.3), // random pitch: no two splashes alike
        });
      const fl = flutter.step(dt, sp, quiet);
      if (fl > 0) soft('sail_flap', BASE.flutter * fl, { x: bx + fx * 0.3, y: SAIL_Y, z: bz + fz * 0.3, ref: 4 });
      if (trig.rope) play('rope_creak', BASE.rope, 1, { x: bx, y: 2, z: bz, ref: 4 });
      if (trig.flap) play('sail_flap', BASE.flap, 1, { x: bx, y: 4, z: bz, ref: 4 });
      if (trig.small)
        playOne(SPLASH_LIGHT, BASE.small, 0.4 + 0.6 * trig.level, {
          x: bx - Math.sin(boat.yaw) * 2,
          y: 0,
          z: bz - Math.cos(boat.yaw) * 2,
          ref: 4,
          rate: 0.85 + rng() * 0.3,
        });
      if (trig.big)
        playOne(SPLASH_HEAVY, BASE.big, 0.5 + 0.5 * trig.level, {
          x: bx - Math.sin(boat.yaw) * 2,
          y: 0,
          z: bz - Math.cos(boat.yaw) * 2,
          ref: 4,
          rate: 0.88 + rng() * 0.24,
        });
      // wildlife events
      while (rTail < rHead) {
        const k = rTail++ % RING;
        if (!quiet) event(rType[k]!, rX[k]!, rY[k]!, rZ[k]!, rS[k]!, ox, oz);
      }
      // rotate the beds once per in-game day, inside a quiet moment
      sinceRot += dt;
      if (quiet && sinceRot >= DAY_SECONDS && day.cur && night.cur) {
        sinceRot = 0;
        void swapBed(day);
        void swapBed(night);
      }
      acc += dt;
      if (acc >= TICK) {
        acc = 0;
        tick(boat, nightF, ox, oz, quiet);
      }
    },
  };
}
