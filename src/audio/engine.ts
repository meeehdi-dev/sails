/**
 * Web Audio engine (independent of three.js).
 *
 * Integration contract:
 * - `unlock()`: call from the start click/keypress (user gesture). Idempotent; creates + resumes the context.
 * - `update(state, dt)`: every frame, after the sim step. No-op until unlocked. Allocation-free.
 * - `setListener(...)`: every frame, from the camera (position, forward, up).
 * - `setPaused(p)`: the cabin (title + pause menu). The world stays alive: ambience/sfx are muffled and quieter; the music crossfades to a small old tinny mono radio (no bass, mid band, hiss) on the right of the room (and back on resume).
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
/** 'ui' = cabin/UI sounds: follow the sfx volume, bypass the muffle. */
export type Bus = 'ambience' | 'sfx' | 'ui';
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
  /** Camera below the water surface: muffles everything (music too) and fades in a rumble + bubbles layer. */
  setUnderwater(under: boolean): void;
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
  BED_GAIN = 0.02, // radio hiss level at full music volume
  RADIO_TC = 0.45, // crossfade time constant between the open music and the radio
  RADIO_GAIN = 0.3,
  UNDER_HZ = 450,
  UNDER_GAIN = 0.55,
  UNDER_TC = 0.15,
  PAUSE_TC = 0.3,
  RUMBLE_GAIN = 0.5,
  RADIO_PAN = 0.3; // slightly right: that is where the radio sits on the desk

/** 4 s of looping brown noise (leaky integrator, normalised); the lowpass hides the loop seam. */
function brownNoise(c: AudioContext): AudioBuffer {
  const len = Math.floor(c.sampleRate * 4),
    buf = c.createBuffer(1, len, c.sampleRate),
    d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) d[i] = (last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02) * 3.5;
  return buf;
}

/** tanh-style soft clip for the radio's little speaker. */
function softClip(): Float32Array<ArrayBuffer> {
  const n = 1024,
    c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = Math.tanh(((i / (n - 1)) * 2 - 1) * 2.2) / Math.tanh(2.2);
  return c;
}

/** 3 s of faint white hiss with a few random pops (loops, so the pops repeat: kept sparse). */
function radioBed(c: AudioContext): AudioBuffer {
  const len = Math.floor(c.sampleRate * 3),
    buf = c.createBuffer(1, len, c.sampleRate),
    d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.5;
  for (let k = 0; k < 7; k++) {
    const at = Math.floor(Math.random() * (len - 200)),
      a = (Math.random() < 0.5 ? -1 : 1) * (2 + Math.random() * 3);
    for (let i = 0; i < 120; i++) d[at + i]! += a * Math.exp(-i / 18) * (Math.random() * 0.6 + 0.4);
  }
  return buf;
}

export function createAudio(): AudioEngine {
  let ctx: AudioContext | null = null;
  let master: GainNode, ambience: GainNode, sfx: GainNode, ui: GainNode, music: GainNode;
  let muffle: BiquadFilterNode, muffleGain: GainNode, musicPause: GainNode, radioGain: GainNode, bedGain: GainNode;
  let paused = false;
  let underwater = false;
  let musicLp: BiquadFilterNode, uwVol: GainNode, uwGain: GainNode;
  let appliedHz = -1,
    appliedGain = -1,
    appliedUw = false,
    appliedPaused = false;
  let bubbleIn = 0; // seconds until the next bubble blip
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
    ui.gain.setTargetAtTime(curve(vols.sfx), t, TC);
    music.gain.setTargetAtTime(curve(vols.music), t, TC);
    bedGain.gain.setTargetAtTime(BED_GAIN * curve(vols.music), t, TC);
    uwVol.gain.setTargetAtTime(curve(vols.ambience), t, TC);
  }

  const muffleTarget = (): { hz: number; gain: number } => ({
    hz: Math.min(paused ? MUFFLE_HZ : OPEN_HZ, underwater ? UNDER_HZ : OPEN_HZ),
    gain: Math.min(paused ? MUFFLE_GAIN : 1, underwater ? UNDER_GAIN : 1),
  });

  /** Moves the muffle filters to the strictest of the paused / underwater targets; no-op when nothing changed. */
  function applyMuffle(): void {
    if (!ctx) return;
    const { hz, gain } = muffleTarget(),
      t = ctx.currentTime;
    const tc = paused !== appliedPaused ? PAUSE_TC : UNDER_TC;
    appliedPaused = paused;
    if (hz !== appliedHz || gain !== appliedGain) {
      appliedHz = hz;
      appliedGain = gain;
      muffle.frequency.cancelScheduledValues(t);
      muffle.frequency.setTargetAtTime(hz, t, tc);
      muffleGain.gain.cancelScheduledValues(t);
      muffleGain.gain.setTargetAtTime(gain, t, tc);
    }
    if (underwater !== appliedUw) {
      appliedUw = underwater;
      musicLp.frequency.setTargetAtTime(underwater ? UNDER_HZ : OPEN_HZ, t, UNDER_TC);
    }
    uwGain.gain.setTargetAtTime(underwater && !paused ? RUMBLE_GAIN : 0, t, 0.1); // ~0.3 s to settle
  }

  /** A short rising sine chirp, only created on the event. */
  function bubble(): void {
    const c = ctx!,
      t = c.currentTime,
      o = c.createOscillator(),
      g = c.createGain(),
      f = 300 + Math.random() * 500,
      d = 0.05 + Math.random() * 0.07;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 2.2, t + d);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g);
    g.connect(uwGain);
    o.onended = () => {
      o.disconnect();
      g.disconnect();
    };
    o.start(t);
    o.stop(t + d + 0.02);
  }

  function build(): AudioContext {
    const c = new AudioContext({ latencyHint: 'playback' });
    master = c.createGain();
    ambience = c.createGain();
    sfx = c.createGain();
    ui = c.createGain();
    music = c.createGain();
    master.gain.value = curve(vols.master);
    ambience.gain.value = curve(vols.ambience);
    sfx.gain.value = curve(vols.sfx);
    ui.gain.value = curve(vols.sfx);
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
    muffle.frequency.value = muffleTarget().hz;
    muffleGain = c.createGain();
    muffleGain.gain.value = muffleTarget().gain;
    musicPause = c.createGain();
    musicPause.gain.value = paused ? 0 : 1; // the open (dry) music
    ambience.connect(muffle);
    sfx.connect(muffle);
    muffle.connect(muffleGain);
    muffleGain.connect(master);
    ui.connect(master);
    music.connect(musicPause);
    // music (open + radio) shares one low-pass that only closes underwater
    musicLp = c.createBiquadFilter();
    musicLp.type = 'lowpass';
    musicLp.Q.value = 0.5;
    musicLp.frequency.value = underwater ? UNDER_HZ : OPEN_HZ;
    musicLp.connect(master);
    musicPause.connect(musicLp);
    // the cabin radio, a small old set: no bass (two stacked steep high-passes), a resonant 1-2 kHz band, highs above ~3 kHz gone,
    // a little soft saturation, mono, faint hiss + crackle, quieter, slightly right. Built once; radioGain crossfades it.
    const hp1 = c.createBiquadFilter(),
      hp2 = c.createBiquadFilter(),
      band = c.createBiquadFilter(),
      lp = c.createBiquadFilter(),
      drive = c.createGain(),
      shaper = c.createWaveShaper(),
      pan = c.createStereoPanner();
    hp1.type = hp2.type = 'highpass';
    hp1.frequency.value = 550;
    hp2.frequency.value = 700;
    hp1.Q.value = hp2.Q.value = 0.8;
    hp1.channelCount = 1; // mono: the input is downmixed here
    hp1.channelCountMode = 'explicit';
    band.type = 'bandpass';
    band.frequency.value = 1500;
    band.Q.value = 1.1;
    drive.gain.value = 3; // the band-pass is quiet: lift it into the saturation
    shaper.curve = softClip();
    shaper.oversample = '2x';
    lp.type = 'lowpass';
    lp.frequency.value = 3000;
    pan.pan.value = RADIO_PAN;
    radioGain = c.createGain();
    radioGain.gain.value = paused ? RADIO_GAIN : 0;
    music.connect(hp1);
    hp1.connect(hp2);
    hp2.connect(band);
    band.connect(drive);
    drive.connect(shaper);
    shaper.connect(lp);
    lp.connect(radioGain);
    const bed = c.createBufferSource(), // looped hiss with sparse pops
      bedLp = c.createBiquadFilter(),
      bedG = c.createGain();
    bed.buffer = radioBed(c);
    bed.loop = true;
    bedLp.type = 'bandpass';
    bedLp.frequency.value = 2500;
    bedGain = bedG;
    bedGain.gain.value = BED_GAIN * curve(vols.music); // follows the music volume (applyVolumes)
    bed.connect(bedLp);
    bedLp.connect(bedGain);
    bedGain.connect(radioGain);
    bed.start();
    radioGain.connect(pan);
    pan.connect(musicLp);
    // underwater layer: brown-noise rumble (bypasses the muffle) + bubble blips, follows the ambience volume
    const rumble = c.createBufferSource(),
      rumbleLp = c.createBiquadFilter();
    rumble.buffer = brownNoise(c);
    rumble.loop = true;
    rumbleLp.type = 'lowpass';
    rumbleLp.frequency.value = 160;
    uwGain = c.createGain();
    uwGain.gain.value = underwater && !paused ? RUMBLE_GAIN : 0;
    uwVol = c.createGain();
    uwVol.gain.value = curve(vols.ambience);
    rumble.connect(rumbleLp);
    rumbleLp.connect(uwGain);
    uwGain.connect(uwVol);
    uwVol.connect(master);
    rumble.start();
    master.connect(comp);
    comp.connect(c.destination);
    ctx = c;
    bubbleIn = 0; // bubbles start right away if already underwater
    applyMuffle();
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

  const bus = (b: Bus | undefined): GainNode => (b === 'ambience' ? ambience : b === 'ui' ? ui : sfx);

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
      applyMuffle();
      musicPause.gain.setTargetAtTime(p ? 0 : 1, t, RADIO_TC);
      radioGain.gain.setTargetAtTime(p ? RADIO_GAIN : 0, t, RADIO_TC);
    },
    setUnderwater(u) {
      if (u === underwater) return;
      underwater = u;
      applyMuffle();
    },
    setVolumes(v) {
      vols = v;
      applyVolumes();
    },
    update(state, dt) {
      if (!layers || !ctx || ctx.state !== 'running') return;
      layers.update(state, dt);
      if (underwater && !paused && (bubbleIn -= dt) <= 0) {
        bubbleIn = 0.4 + Math.random() * 2.6;
        bubble();
      }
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
