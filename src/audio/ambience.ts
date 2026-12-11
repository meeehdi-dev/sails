/**
 * Sample-based ambience + one-shots on top of the engine's graph (src/audio/engine.ts `graph()`).
 *
 * Contract: `start()` once after the first user gesture (lazy loads: beds first, then the rest; never throws).
 * `update(dt, boat, night, ox, oz)` every playing frame (no allocations; params are scheduled at 10 Hz); returns nothing, read `quiet`.
 * `onWildlife(e)` copies the (reused) event into a ring buffer; it is played on the next update.
 * All positions are LOCAL (world - origin), the same space as the listener.
 */
import { catalog } from '../assets/catalog.ts';
import type { BoatState } from '../boat/physics.ts';
import type { WildlifeEvent } from '../wildlife/wildlife.ts';
import type { NearestIsland } from '../world/state.ts';
import type { AudioEngine } from './engine.ts';
import { makeNoiseBuffer } from './layers.ts';
import { QUIET_GAIN, createQuiet, createTriggers, crossfade, lifeGain, makeTriggerOut, shoreGain, type Pair } from './mix.ts';

type Graph = NonNullable<ReturnType<AudioEngine['graph']>>;

/** Integrated loudness (LUFS) of the shipped one-shots, measured with ffmpeg ebur128: used to level them against REF_LUFS. */
const LUFS: Readonly<Record<string, number>> = {
  'fish-jump': -20.4, 'sail-flap-1': -20, 'sail-flap-2-1': -30.9, 'sail-flap-2-2': -35.3, 'sail-flap-2-3': -32.8, 'sail-flap-2-4': -30.4,
  'sail-flap-3-1': -26.9, 'sail-flap-3-2': -30.2, 'sail-flap-3-3': -26.4, 'rope-creak-a-1': -25, 'rope-creak-a-2': -29.5, 'rope-creak-a-3': -29.1,
  'rope-creak-b-1': -29.7, 'rope-creak-b-2': -28.1, 'rope-creak-b-3': -26.6, 'rope-creak-b-4': -30.8, 'rope-creak-c': -33.7,
  seagull: -20.1, 'splash-big': -20.2, 'splash-small-1': -28.1, 'splash-small-2': -23.6, 'whale-1': -19.1, 'whale-2': -20,
};
const REF_LUFS = -26, MAX_COMP = 4;

/** Max gains (before the bus): the bed loops are ~-28 LUFS, so these lift them to about -24. */
export const BED_GAIN = 1.6, SHORE_GAIN = 1.2, LIFE_GAIN = 1.4;
const BASE = { rope: 0.5, flap: 0.7, small: 0.7, big: 0.9, gull: 0.45, fish: 0.5, whale: 0.9 } as const;
/** Bed field: N mono emitters on the water, anchored in WORLD space (so the boat sails past them), re-placed when left behind. */
const EMITTERS = 4, EM_MIN = 25, EM_MAX = 40, EM_FAR = 55, EM_DRIFT = 0.4, EM_GAIN = 0.5; // 4 decorrelated sources at 0.5 sum to the old stereo bed's power
const TICK = 0.1, DAY_SECONDS = 240, BED_FADE = 8;
const RING = 16;
const EV = ['fishJump', 'splash', 'dolphinJump', 'dolphinBreath', 'gullCall', 'whaleBlow', 'whaleSong', 'whaleSighted'] as const;

/** `mix[i]` feeds emitter i of the bed field. */
interface Slot { names: string[]; cur: Bed | null; idx: number; mix: GainNode[]; loading: boolean }
interface Bed { srcs: AudioBufferSourceNode[]; fades: GainNode[] }
interface Pan { p: PannerNode; g: GainNode; src: AudioBufferSourceNode }

const entries = (category: string): string[] => Object.keys(catalog.audio).filter((k) => catalog.audio[k]!.category === category);
const pick = <T>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)]!;
const comp = (name: string): number => Math.min(MAX_COMP, 10 ** ((REF_LUFS - (LUFS[name] ?? REF_LUFS)) / 20)) * (catalog.audio[name]?.gain ?? 1);

function setPos(p: PannerNode, x: number, y: number, z: number, t: number, tc: number): void {
  if (p.positionX) { p.positionX.setTargetAtTime(x, t, tc); p.positionY.setTargetAtTime(y, t, tc); p.positionZ.setTargetAtTime(z, t, tc); } else p.setPosition(x, y, z);
}

export interface Ambience {
  start(): void;
  update(dt: number, boat: BoatState, night: number, ox: number, oz: number): void;
  onWildlife(e: WildlifeEvent): void;
  /** In a quiet moment (also tells the music director). */
  readonly quiet: boolean;
}

export function createAmbience(audio: AudioEngine, nearest: (x: number, z: number, out: NearestIsland) => boolean, rng: () => number = Math.random): Ambience {
  const quietSched = createQuiet(rng), triggers = createTriggers(rng), trig = makeTriggerOut();
  const cross: Pair = { a: 1, b: 0 }, near: NearestIsland = { dist: 0, shoreX: 0, shoreZ: 0, centerX: 0, centerZ: 0, radius: 0, hasTrees: false, treesX: 0, treesZ: 0 };
  const bufs = new Map<string, AudioBuffer>();
  const day: Slot = { names: entries('sea_ambience'), cur: null, idx: 0, mix: [], loading: false };
  const night: Slot = { names: entries('night_ambience'), cur: null, idx: 0, mix: [], loading: false };
  const shoreNames = entries('shore_waves'), birdNames = entries('birds_day'), cicadaNames = entries('cicadas_night');
  const oneShots = ['sail_flap', 'rope_creak', 'splash_small', 'splash_big', 'seagull', 'fish_jump', 'whale'];

  let g: Graph | null = null, started = false, shore: Pan | null = null, birds: Pan | null = null, cicadas: Pan | null = null;
  let wet: GainNode | null = null, noise: AudioBuffer | null = null;
  // emitters: panner + dip gain (ducks while it is moved), world position, drift velocity, pending move time
  const emP: PannerNode[] = [], emG: GainNode[] = [];
  const emX = new Float64Array(EMITTERS), emZ = new Float64Array(EMITTERS), emVX = new Float64Array(EMITTERS), emVZ = new Float64Array(EMITTERS), emMove = new Float64Array(EMITTERS).fill(-1);
  let emReady = false, lastOx = NaN, lastOz = NaN;
  let acc = 0, sinceRot = 0, wasQuiet = false;
  // ring buffer of wildlife events (world coordinates)
  const rType = new Int8Array(RING), rX = new Float64Array(RING), rY = new Float64Array(RING), rZ = new Float64Array(RING), rS = new Float64Array(RING);
  let rHead = 0, rTail = 0;

  const load = async (name: string): Promise<AudioBuffer | null> => {
    const have = bufs.get(name); if (have) return have;
    const e = catalog.audio[name]; if (!e) return null;
    try { const b = await audio.loadBuffer(e.url); bufs.set(name, b); return b; } catch (err) { console.warn('ambience: failed to load', name, err); return null; }
  };
  const loadFresh = async (name: string): Promise<AudioBuffer | null> => {
    const e = catalog.audio[name]; if (!e) return null;
    try { return await audio.loadBuffer(e.url); } catch (err) { console.warn('ambience: failed to load', name, err); return null; }
  };

  function loopInto(buf: AudioBuffer, dests: readonly GainNode[], fadeIn: number): Bed {
    const c = g!.ctx, bed: Bed = { srcs: [], fades: [] };
    for (const dest of dests) { // one source per emitter, each at its own offset: they decorrelate
      const fade = c.createGain(); fade.gain.value = 0;
      fade.gain.setTargetAtTime(1, c.currentTime, fadeIn / 3);
      const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
      src.connect(fade); fade.connect(dest);
      src.start(0, ((bed.srcs.length + Math.random()) / dests.length) * buf.duration);
      bed.srcs.push(src); bed.fades.push(fade);
    }
    return bed;
  }

  function stopBed(b: Bed): void {
    const c = g!.ctx;
    b.srcs.forEach((src, i) => {
      const fade = b.fades[i]!;
      fade.gain.setTargetAtTime(0, c.currentTime, BED_FADE / 3);
      src.stop(c.currentTime + BED_FADE + 1);
      src.onended = () => { src.disconnect(); fade.disconnect(); };
    });
  }

  function panLoop(buf: AudioBuffer): Pan {
    const c = g!.ctx;
    const gain = c.createGain(); gain.gain.value = 0;
    const p = c.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 1; p.rolloffFactor = 0; // we drive the gain
    const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
    src.connect(gain); gain.connect(p); p.connect(g!.ambience);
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
    } finally { slot.loading = false; }
  }

  async function boot(): Promise<void> {
    // beds first
    for (const s of [day, night]) {
      if (!s.names.length) continue;
      s.idx = Math.floor(rng() * s.names.length) - 1; // swapBed advances first
      s.idx = (s.idx + s.names.length) % s.names.length;
      await swapBed(s);
    }
    for (const [names, set] of [[shoreNames, 'shore'], [birdNames, 'birds'], [cicadaNames, 'cicadas']] as const) {
      if (!names.length) continue;
      const buf = await loadFresh(pick(names));
      if (!buf || !g) continue;
      if (set === 'shore') shore = panLoop(buf); else if (set === 'birds') birds = panLoop(buf); else cicadas = panLoop(buf);
    }
    for (const cat of oneShots) for (const n of entries(cat)) await load(n);
  }

  function init(c: AudioContext): Graph {
    const gr = g!;
    for (let i = 0; i < EMITTERS; i++) {
      const p = c.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 30; p.rolloffFactor = 0.3;
      p.channelCount = 1; p.channelCountMode = 'explicit'; // explicit mono downmix of the stereo bed
      const dip = c.createGain(); dip.gain.value = 1;
      dip.connect(p); p.connect(gr.ambience);
      for (const s of [day, night]) { const m = c.createGain(); m.gain.value = 0; m.connect(dip); s.mix.push(m); }
      emP.push(p); emG.push(dip);
    }
    noise = makeNoiseBuffer(c, 3, 'pink');
    // Reverb-ish tail: exponentially decaying, softly low-passed noise (a "water" send), 3.5 s.
    const len = Math.floor(c.sampleRate * 3.5), ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch); let lp = 0;
      for (let i = 0; i < len; i++) { lp += 0.35 * ((Math.random() * 2 - 1) - lp); d[i] = lp * Math.exp(-(i / c.sampleRate) * 1.8) * 1.4; }
    }
    const conv = c.createConvolver(); conv.buffer = ir;
    wet = c.createGain(); wet.gain.value = 1;
    wet.connect(conv); conv.connect(gr.sfx);
    return gr;
  }

  interface ShotOpts { gain: number; rate?: number; x?: number; y?: number; z?: number; ref?: number; roll?: number; lp?: number; wet?: number; offset?: number; dur?: number }
  /** Fire-and-forget one-shot with optional pan/low-pass/reverb send/trim; every node is disconnected on end. */
  function shot(buf: AudioBuffer, o: ShotOpts): void {
    const gr = g!, c = gr.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = buf; src.playbackRate.value = o.rate ?? 1;
    const env = c.createGain(); env.gain.value = o.gain;
    src.connect(env);
    const nodes: AudioNode[] = [env];
    let out: AudioNode = env;
    if (o.lp) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; out.connect(f); out = f; nodes.push(f); }
    if (o.x !== undefined) {
      const p = c.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = o.ref ?? 5; p.rolloffFactor = o.roll ?? 1;
      setPos(p, o.x, o.y ?? 0, o.z ?? 0, t, 0); out.connect(p); out = p; nodes.push(p);
    }
    out.connect(gr.sfx);
    if (o.wet && wet) { const s = c.createGain(); s.gain.value = o.wet; out.connect(s); s.connect(wet); nodes.push(s); }
    if (o.dur) { // trimmed segment: short attack and release
      env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(o.gain, t + 0.06);
      env.gain.setValueAtTime(o.gain, t + Math.max(0.07, o.dur - 0.5)); env.gain.linearRampToValueAtTime(0, t + o.dur);
      src.start(t, o.offset ?? 0, o.dur);
    } else src.start(t);
    src.onended = () => { src.disconnect(); for (const n of nodes) n.disconnect(); };
  }

  const play = (cat: string, base: number, lvl: number, o: Omit<ShotOpts, 'gain'> = {}): void => {
    const names = entries(cat).filter((n) => bufs.has(n));
    if (!names.length) return;
    const n = pick(names);
    shot(bufs.get(n)!, { ...o, gain: base * comp(n) * lvl, rate: (o.rate ?? 1) * (0.95 + rng() * 0.1) });
  };

  /** Procedural noise puff: band-passed, enveloped. */
  function puff(x: number, y: number, z: number, f0: number, f1: number, q: number, peak: number, attack: number, dur: number, ref: number, roll: number): void {
    if (!noise) return;
    const gr = g!, c = gr.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = noise; src.loop = true;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const env = c.createGain(); env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(peak, t + attack); env.gain.setTargetAtTime(0, t + attack, dur / 4);
    const p = c.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = ref; p.rolloffFactor = roll; setPos(p, x, y, z, t, 0);
    src.connect(f); f.connect(env); env.connect(p); p.connect(gr.sfx);
    if (wet) { const s = c.createGain(); s.gain.value = 0.25; p.connect(s); s.connect(wet); src.addEventListener('ended', () => s.disconnect()); }
    src.onended = () => { src.disconnect(); f.disconnect(); env.disconnect(); p.disconnect(); };
    src.start(t, rng() * 2, dur * 1.5); src.stop(t + dur * 1.5);
  }

  /** Gentle dolphin whistle: a short FM-ed sine glide. */
  function whistle(x: number, y: number, z: number): void {
    const gr = g!, c = gr.ctx, t = c.currentTime, dur = 0.5 + rng() * 0.2, f = 2000 + rng() * 600;
    const osc = c.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueAtTime(f, t); osc.frequency.exponentialRampToValueAtTime(f * 1.7, t + dur * 0.45); osc.frequency.exponentialRampToValueAtTime(f * 1.2, t + dur);
    const mod = c.createOscillator(); mod.frequency.value = 28; const md = c.createGain(); md.gain.value = 140; mod.connect(md); md.connect(osc.frequency);
    const env = c.createGain(); env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(0.045, t + 0.08); env.gain.linearRampToValueAtTime(0, t + dur);
    const p = c.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 12; p.rolloffFactor = 1; setPos(p, x, y, z, t, 0);
    osc.connect(env); env.connect(p); p.connect(gr.sfx);
    osc.onended = () => { osc.disconnect(); mod.disconnect(); md.disconnect(); env.disconnect(); p.disconnect(); };
    osc.start(t); mod.start(t); osc.stop(t + dur + 0.05); mod.stop(t + dur + 0.05);
  }

  function event(type: number, wx: number, wy: number, wz: number, size: number, ox: number, oz: number): void {
    const x = wx - ox, z = wz - oz, y = wy, s = Math.min(1, Math.max(0.2, size));
    switch (EV[type]) {
      case 'gullCall': play('seagull', BASE.gull, 1, { x, y, z, ref: 25, roll: 0.9, rate: 0.9 + rng() * 0.25 }); break;
      case 'fishJump': {
        const names = entries('fish_jump').filter((n) => bufs.has(n)); if (!names.length) break;
        const n = names[0]!, b = bufs.get(n)!, dur = 2.2;
        shot(b, { gain: BASE.fish * comp(n) * (0.5 + s), x, y, z, ref: 6, roll: 1.2, rate: 0.95 + rng() * 0.1, offset: rng() * Math.max(0, b.duration - dur), dur });
        break;
      }
      case 'splash': play('splash_small', BASE.small, 0.3 + 0.7 * s, { x, y, z, ref: 6, roll: 1.2 }); break;
      case 'dolphinJump': whistle(x, y, z); play('splash_small', BASE.small, 0.9, { x, y, z, ref: 8, roll: 1 }); break;
      case 'dolphinBreath': puff(x, y, z, 1800, 900, 0.9, 0.45, 0.04, 0.45, 8, 1.1); break;
      case 'whaleBlow': puff(x, y, z, 1100, 350, 0.6, 1.1, 0.14, 2.2, 30, 0.8); break;
      case 'whaleSong': play('whale', BASE.whale, 1, { x, y, z, ref: 60, roll: 0.55, lp: 2200, wet: 0.7 }); break;
      default: break;
    }
  }

  /** Pick a spot 25-40 m from the boat, biased ahead of it (so the field is sailed through). */
  function place(i: number, boat: BoatState, ang: number): void {
    const r = EM_MIN + rng() * (EM_MAX - EM_MIN), a = ang + (rng() - 0.5) * 0.6;
    emX[i] = boat.x + Math.cos(a) * r; emZ[i] = boat.z + Math.sin(a) * r;
    const d = rng() * Math.PI * 2;
    emVX[i] = Math.cos(d) * EM_DRIFT * (0.3 + rng()); emVZ[i] = Math.sin(d) * EM_DRIFT * (0.3 + rng());
  }

  function moveEmitters(boat: BoatState, ox: number, oz: number, t: number): void {
    const tc = ox === lastOx && oz === lastOz ? 0.1 : 0; // a floating-origin rebase: jump, don't glide
    lastOx = ox; lastOz = oz;
    const heading = Math.atan2(-Math.cos(boat.yaw), -Math.sin(boat.yaw)); // forward = (-sin yaw, -cos yaw)
    for (let i = 0; i < EMITTERS; i++) {
      if (!emReady) { place(i, boat, ((i + rng()) * Math.PI * 2) / EMITTERS); setPos(emP[i]!, emX[i]! - ox, 0.5, emZ[i]! - oz, t, 0); continue; }
      if (emMove[i]! >= 0) { // ducked: jump to the new spot, then fade back in
        if (t < emMove[i]!) continue;
        emMove[i] = -1; setPos(emP[i]!, emX[i]! - ox, 0.5, emZ[i]! - oz, t, 0); emG[i]!.gain.setTargetAtTime(1, t, 0.3); continue;
      }
      emX[i] = emX[i]! + emVX[i]! * TICK; emZ[i] = emZ[i]! + emVZ[i]! * TICK;
      const dx = emX[i]! - boat.x, dz = emZ[i]! - boat.z;
      if (dx * dx + dz * dz > EM_FAR * EM_FAR) { place(i, boat, heading); emG[i]!.gain.setTargetAtTime(0, t, 0.1); emMove[i] = t + 0.5; continue; }
      setPos(emP[i]!, emX[i]! - ox, 0.5, emZ[i]! - oz, t, tc);
    }
    emReady = true;
  }

  function tick(boat: BoatState, nightF: number, ox: number, oz: number, quiet: boolean): void {
    const c = g!.ctx, t = c.currentTime;
    crossfade(nightF, cross);
    const q = quiet ? QUIET_GAIN : 1;
    moveEmitters(boat, ox, oz, t);
    for (let i = 0; i < EMITTERS; i++) {
      day.mix[i]!.gain.setTargetAtTime(BED_GAIN * EM_GAIN * cross.a * q, t, 1.2);
      night.mix[i]!.gain.setTargetAtTime(BED_GAIN * EM_GAIN * cross.b * q, t, 1.2);
    }
    const isl = nearest(boat.x, boat.z, near);
    const sg = isl ? shoreGain(near.dist) : 0, lg = isl ? lifeGain(near.dist, near.hasTrees) : 0;
    if (shore) {
      shore.g.gain.setTargetAtTime(SHORE_GAIN * sg, t, 0.5);
      if (isl) setPos(shore.p, near.shoreX - ox, 0, near.shoreZ - oz, t, 0.05);
    }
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
    get quiet() { return wasQuiet; },
    start() {
      const gr = audio.graph(); // after unlock(): the context exists
      if (started || !gr) return;
      started = true; g = gr; init(gr.ctx);
      void boot().catch((e) => console.warn('ambience: boot failed', e));
    },
    onWildlife(e) {
      const i = EV.indexOf(e.type as (typeof EV)[number]);
      if (i < 0 || e.type === 'whaleSighted' || rHead - rTail >= RING) return;
      const k = rHead++ % RING;
      rType[k] = i; rX[k] = e.x; rY[k] = e.y; rZ[k] = e.z; rS[k] = e.size;
    },
    update(dt, boat, nightF, ox, oz) {
      const quiet = quietSched.update(dt);
      wasQuiet = quiet;
      const gr = audio.graph();
      if (!gr || gr.ctx.state !== 'running') { rTail = rHead; return; } // nothing audible yet: drop events
      if (!g) return;
      // one-shots from the boat
      triggers.step(dt, boat, quiet, trig);
      const bx = boat.x - ox, bz = boat.z - oz;
      if (trig.rope) play('rope_creak', BASE.rope, 1, { x: bx, y: 2, z: bz, ref: 4 });
      if (trig.flap) play('sail_flap', BASE.flap, 1, { x: bx, y: 4, z: bz, ref: 4 });
      if (trig.small) play('splash_small', BASE.small, 0.4 + 0.6 * trig.level, { x: bx - Math.sin(boat.yaw) * 2, y: 0, z: bz - Math.cos(boat.yaw) * 2, ref: 4 });
      if (trig.big) play('splash_big', BASE.big, 0.5 + 0.5 * trig.level, { x: bx - Math.sin(boat.yaw) * 2, y: 0, z: bz - Math.cos(boat.yaw) * 2, ref: 4 });
      // wildlife events
      while (rTail < rHead) {
        const k = rTail++ % RING;
        if (!quiet) event(rType[k]!, rX[k]!, rY[k]!, rZ[k]!, rS[k]!, ox, oz);
      }
      // rotate the beds once per in-game day, inside a quiet moment
      sinceRot += dt;
      if (quiet && sinceRot >= DAY_SECONDS && day.cur && night.cur) { sinceRot = 0; void swapBed(day); void swapBed(night); }
      acc += dt;
      if (acc >= TICK) { acc = 0; tick(boat, nightF, ox, oz, quiet); }
    },
  };
}
