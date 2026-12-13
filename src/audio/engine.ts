/**
 * Web Audio engine (independent of three.js).
 *
 * Integration contract:
 * - `unlock()`: call from the start click/keypress (user gesture). Idempotent; creates + resumes the context.
 * - `update(state, dt)`: every frame, after the sim step. No-op until unlocked. Allocation-free.
 * - `setListener(...)`: every frame, from the camera (position, forward, up).
 * - `setPaused(p)`: the cabin (title + pause menu). The world stays alive: ambience/sfx are muffled and quieter; the music crossfades to a small band-limited radio on the right of the room (and back on resume).
 * - `setVolumes({master, ambience, sfx, music})`: 0..1 each, from settings, whenever they change (also fine before unlock).
 * - Music: `playMusic(url, fadeIn)` / `fadeOutMusic(sec)` / `onMusicEnded(cb)` (cb fires on end or error). No-op before unlock.
 */
import { createLayers, type Layers } from './layers.ts';
import type { AudioState } from './state.ts';

export interface Volumes {
  master: number;
  ambience: number;
  sfx: number;
  music: number;
}
export type Bus = 'ambience' | 'sfx';
export interface SoundOpts {
  bus?: Bus;
  gain?: number;
  x?: number;
  y?: number;
  z?: number;
  rate?: number;
}

export interface AudioEngine {
  unlock(): Promise<void>;
  setPaused(paused: boolean): void;
  setVolumes(v: Volumes): void;
  update(state: AudioState, dt: number): void;
  setListener(
    px: number,
    py: number,
    pz: number,
    fx: number,
    fy: number,
    fz: number,
    ux: number,
    uy: number,
    uz: number,
  ): void;
  loadBuffer(url: string): Promise<AudioBuffer>;
  /** The live context + buses once unlocked (null before): lets ambience.ts build its own panned/filtered graphs. */
  graph(): { ctx: AudioContext; ambience: GainNode; sfx: GainNode; music: GainNode } | null;
  /** Fire-and-forget; spatialized if x/y/z given. */
  playOneShot(buffer: AudioBuffer, opts?: SoundOpts): void;
  /** Returns a stop function. */
  loop(buffer: AudioBuffer, opts?: SoundOpts): () => void;
  /** Streams `url` through one shared element, fading in over `fadeIn` s. Replaces any current track. */
  playMusic(url: string, fadeIn: number): void;
  /** Fades the current track to silence over `sec`, then pauses it (fires the ended callback). */
  fadeOutMusic(sec: number): void;
  /** Called when a track ends, fails, or finishes fading out. */
  onMusicEnded(cb: () => void): void;
}

const curve = (v: number): number => {
  const c = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
  return c * c;
};
const TC = 0.05;
// Indoors (the cabin): softened, not shut away, so the rain on the roof stays audible.
const MUFFLE_HZ = 900,
  MUFFLE_GAIN = 0.6,
  OPEN_HZ = 20000,
  RADIO_TC = 0.45, // crossfade time constant between the open music and the radio
  RADIO_GAIN = 0.4,
  RADIO_PAN = 0.4; // slightly right: that is where the radio sits on the desk

export function createAudio(): AudioEngine {
  let ctx: AudioContext | null = null;
  let master: GainNode, ambience: GainNode, sfx: GainNode, music: GainNode;
  let muffle: BiquadFilterNode, muffleGain: GainNode, musicPause: GainNode, radioGain: GainNode;
  let paused = false;
  let musicEl: HTMLAudioElement | null = null,
    musicFade: GainNode | null = null;
  let musicCb: () => void = () => {};
  let fadeTimer = 0;
  let musicLive = false; // a track is loaded and not yet reported as ended
  let layers: Layers | null = null;
  let vols: Volumes = { master: 0.5, ambience: 1, sfx: 1, music: 1 };

  function applyVolumes(): void {
    if (!ctx) return;
    const t = ctx.currentTime;
    master.gain.setTargetAtTime(curve(vols.master), t, TC);
    ambience.gain.setTargetAtTime(curve(vols.ambience), t, TC);
    sfx.gain.setTargetAtTime(curve(vols.sfx), t, TC);
    music.gain.setTargetAtTime(curve(vols.music), t, TC);
  }

  function build(): AudioContext {
    const c = new AudioContext({ latencyHint: 'playback' });
    master = c.createGain();
    ambience = c.createGain();
    sfx = c.createGain();
    music = c.createGain();
    master.gain.value = curve(vols.master);
    ambience.gain.value = curve(vols.ambience);
    sfx.gain.value = curve(vols.sfx);
    music.gain.value = curve(vols.music);
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 24;
    comp.ratio.value = 3;
    comp.attack.value = 0.02;
    comp.release.value = 0.3;
    // pause: ambience + sfx go through a low-pass and a duck gain, music through a fade gain
    muffle = c.createBiquadFilter();
    muffle.type = 'lowpass';
    muffle.Q.value = 0.5;
    muffle.frequency.value = paused ? MUFFLE_HZ : OPEN_HZ;
    muffleGain = c.createGain();
    muffleGain.gain.value = paused ? MUFFLE_GAIN : 1;
    musicPause = c.createGain();
    musicPause.gain.value = paused ? 0 : 1; // the open (dry) music
    ambience.connect(muffle);
    sfx.connect(muffle);
    muffle.connect(muffleGain);
    muffleGain.connect(master);
    music.connect(musicPause);
    musicPause.connect(master);
    // the cabin radio: lows cut below ~300 Hz, a small nasal bump, soft highs above ~4 kHz, quieter, panned right
    const hp = c.createBiquadFilter(),
      mid = c.createBiquadFilter(),
      lp = c.createBiquadFilter(),
      pan = c.createStereoPanner();
    hp.type = 'highpass';
    hp.frequency.value = 300;
    mid.type = 'peaking';
    mid.frequency.value = 1500;
    mid.gain.value = 3;
    lp.type = 'lowpass';
    lp.frequency.value = 4000;
    pan.pan.value = RADIO_PAN;
    radioGain = c.createGain();
    radioGain.gain.value = paused ? RADIO_GAIN : 0;
    music.connect(hp);
    hp.connect(mid);
    mid.connect(lp);
    lp.connect(radioGain);
    radioGain.connect(pan);
    pan.connect(master);
    master.connect(comp);
    comp.connect(c.destination);
    ctx = c;
    layers = createLayers(c, ambience);
    return c;
  }

  function musicEnded(): void {
    clearTimeout(fadeTimer);
    if (!musicLive) return;
    musicLive = false;
    musicCb();
  }

  // One element + one MediaElementAudioSourceNode for the whole session (a source can only be created once per element).
  function ensureMusic(): HTMLAudioElement {
    if (musicEl) return musicEl;
    const el = new Audio();
    el.preload = 'auto';
    el.addEventListener('ended', musicEnded);
    el.addEventListener('error', musicEnded);
    musicFade = ctx!.createGain();
    musicFade.gain.value = 0;
    ctx!.createMediaElementSource(el).connect(musicFade);
    musicFade.connect(music);
    return (musicEl = el);
  }

  const bus = (b: Bus | undefined): GainNode => (b === 'ambience' ? ambience : sfx);

  function route(src: AudioBufferSourceNode, o: SoundOpts): AudioNode[] {
    const c = ctx!;
    const g = c.createGain();
    g.gain.value = o.gain ?? 1;
    src.playbackRate.value = o.rate ?? 1;
    src.connect(g);
    if (o.x === undefined) {
      g.connect(bus(o.bus));
      return [g];
    }
    const p = c.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = 5;
    p.rolloffFactor = 1;
    p.positionX.value = o.x;
    p.positionY.value = o.y ?? 0;
    p.positionZ.value = o.z ?? 0;
    g.connect(p);
    p.connect(bus(o.bus));
    return [g, p];
  }

  return {
    async unlock() {
      const c = ctx ?? build();
      if (c.state !== 'running') await c.resume();
    },
    setPaused(p) {
      paused = p;
      if (!ctx) return;
      const t = ctx.currentTime;
      muffle.frequency.cancelScheduledValues(t);
      muffle.frequency.setTargetAtTime(p ? MUFFLE_HZ : OPEN_HZ, t, 0.3);
      muffleGain.gain.cancelScheduledValues(t);
      muffleGain.gain.setTargetAtTime(p ? MUFFLE_GAIN : 1, t, 0.3);
      musicPause.gain.setTargetAtTime(p ? 0 : 1, t, RADIO_TC);
      radioGain.gain.setTargetAtTime(p ? RADIO_GAIN : 0, t, RADIO_TC);
    },
    setVolumes(v) {
      vols = v;
      applyVolumes();
    },
    update(state, dt) {
      if (layers && ctx && ctx.state === 'running') layers.update(state, dt);
    },
    setListener(px, py, pz, fx, fy, fz, ux, uy, uz) {
      if (!ctx) return;
      const l = ctx.listener,
        t = ctx.currentTime;
      if (l.positionX) {
        l.positionX.setTargetAtTime(px, t, 0.02);
        l.positionY.setTargetAtTime(py, t, 0.02);
        l.positionZ.setTargetAtTime(pz, t, 0.02);
        l.forwardX.setTargetAtTime(fx, t, 0.02);
        l.forwardY.setTargetAtTime(fy, t, 0.02);
        l.forwardZ.setTargetAtTime(fz, t, 0.02);
        l.upX.setTargetAtTime(ux, t, 0.02);
        l.upY.setTargetAtTime(uy, t, 0.02);
        l.upZ.setTargetAtTime(uz, t, 0.02);
      } else {
        l.setPosition(px, py, pz);
        l.setOrientation(fx, fy, fz, ux, uy, uz);
      }
    },
    playMusic(url, fadeIn) {
      if (!ctx) return;
      const el = ensureMusic(),
        g = musicFade!.gain,
        t = ctx.currentTime;
      clearTimeout(fadeTimer);
      musicLive = true; // a replaced track silently supersedes the old one (no ended callback)
      el.src = url;
      g.cancelScheduledValues(t);
      g.setValueAtTime(0, t);
      g.linearRampToValueAtTime(1, t + Math.max(0.01, fadeIn));
      el.play().catch(() => musicEnded()); // autoplay block / bad file: report as ended so the director reschedules
    },
    fadeOutMusic(sec) {
      if (!ctx || !musicEl || !musicFade || !musicLive) return;
      const g = musicFade.gain,
        t = ctx.currentTime;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(0, t + Math.max(0.01, sec));
      clearTimeout(fadeTimer);
      fadeTimer = window.setTimeout(
        () => {
          musicEl?.pause();
          musicEnded();
        },
        sec * 1000 + 100,
      );
    },
    onMusicEnded(cb) {
      musicCb = cb;
    },
    graph() {
      return ctx ? { ctx, ambience, sfx, music } : null;
    },
    async loadBuffer(url) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`audio: ${url} ${res.status}`);
      const data = await res.arrayBuffer();
      return (ctx ?? build()).decodeAudioData(data);
    },
    playOneShot(buffer, o = {}) {
      if (!ctx) return;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const nodes = route(src, o);
      src.onended = () => {
        src.disconnect();
        for (const n of nodes) n.disconnect();
      };
      src.start();
    },
    loop(buffer, o = {}) {
      if (!ctx) return () => {};
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const nodes = route(src, o);
      src.start(0, Math.random() * buffer.duration);
      return () => {
        src.stop();
        src.disconnect();
        for (const n of nodes) n.disconnect();
      };
    },
  };
}
