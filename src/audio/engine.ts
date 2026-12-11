/**
 * Web Audio engine (independent of three.js).
 *
 * Integration contract:
 * - `unlock()`: call from the start click/keypress (user gesture). Idempotent; creates + resumes the context.
 * - `update(state, dt)`: every frame, after the sim step. No-op until unlocked. Allocation-free.
 * - `setListener(...)`: every frame, from the camera (position, forward, up).
 * - `suspend()` / `resume()`: on pause and `visibilitychange` (hidden/visible).
 * - `setVolumes({master, ambience, sfx})`: 0..1 each, from settings, whenever they change (also fine before unlock).
 */
import { createLayers, type Layers } from './layers.ts';
import type { AudioState } from './state.ts';

export interface Volumes { master: number; ambience: number; sfx: number }
export type Bus = 'ambience' | 'sfx';
export interface SoundOpts { bus?: Bus; gain?: number; x?: number; y?: number; z?: number; rate?: number }

export interface AudioEngine {
  unlock(): Promise<void>;
  suspend(): void;
  resume(): void;
  setVolumes(v: Volumes): void;
  update(state: AudioState, dt: number): void;
  setListener(px: number, py: number, pz: number, fx: number, fy: number, fz: number, ux: number, uy: number, uz: number): void;
  loadBuffer(url: string): Promise<AudioBuffer>;
  /** Fire-and-forget; spatialized if x/y/z given. */
  playOneShot(buffer: AudioBuffer, opts?: SoundOpts): void;
  /** Returns a stop function. */
  loop(buffer: AudioBuffer, opts?: SoundOpts): () => void;
}

const curve = (v: number): number => { const c = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0)); return c * c; };
const TC = 0.05;

export function createAudio(): AudioEngine {
  let ctx: AudioContext | null = null;
  let master: GainNode, ambience: GainNode, sfx: GainNode;
  let layers: Layers | null = null;
  let vols: Volumes = { master: 0.8, ambience: 1, sfx: 1 };
  let wantSuspended = false;

  function applyVolumes(): void {
    if (!ctx) return;
    const t = ctx.currentTime;
    master.gain.setTargetAtTime(curve(vols.master), t, TC);
    ambience.gain.setTargetAtTime(curve(vols.ambience), t, TC);
    sfx.gain.setTargetAtTime(curve(vols.sfx), t, TC);
  }

  function build(): AudioContext {
    const c = new AudioContext({ latencyHint: 'playback' });
    master = c.createGain(); ambience = c.createGain(); sfx = c.createGain();
    master.gain.value = curve(vols.master); ambience.gain.value = curve(vols.ambience); sfx.gain.value = curve(vols.sfx);
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -18; comp.knee.value = 24; comp.ratio.value = 3; comp.attack.value = 0.02; comp.release.value = 0.3;
    ambience.connect(master); sfx.connect(master); master.connect(comp); comp.connect(c.destination);
    ctx = c;
    layers = createLayers(c, ambience);
    return c;
  }

  const bus = (b: Bus | undefined): GainNode => (b === 'ambience' ? ambience : sfx);

  function route(src: AudioBufferSourceNode, o: SoundOpts): AudioNode[] {
    const c = ctx!;
    const g = c.createGain(); g.gain.value = o.gain ?? 1;
    src.playbackRate.value = o.rate ?? 1;
    src.connect(g);
    if (o.x === undefined) { g.connect(bus(o.bus)); return [g]; }
    const p = c.createPanner();
    p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 5; p.rolloffFactor = 1;
    p.positionX.value = o.x; p.positionY.value = o.y ?? 0; p.positionZ.value = o.z ?? 0;
    g.connect(p); p.connect(bus(o.bus));
    return [g, p];
  }

  return {
    async unlock() {
      const c = ctx ?? build();
      if (c.state !== 'running' && !wantSuspended) await c.resume();
    },
    suspend() { wantSuspended = true; if (ctx && ctx.state === 'running') void ctx.suspend(); },
    resume() { wantSuspended = false; if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => {}); },
    setVolumes(v) { vols = v; applyVolumes(); },
    update(state, dt) { if (layers && ctx && ctx.state === 'running') layers.update(state, dt); },
    setListener(px, py, pz, fx, fy, fz, ux, uy, uz) {
      if (!ctx) return;
      const l = ctx.listener, t = ctx.currentTime;
      if (l.positionX) {
        l.positionX.setTargetAtTime(px, t, 0.02); l.positionY.setTargetAtTime(py, t, 0.02); l.positionZ.setTargetAtTime(pz, t, 0.02);
        l.forwardX.setTargetAtTime(fx, t, 0.02); l.forwardY.setTargetAtTime(fy, t, 0.02); l.forwardZ.setTargetAtTime(fz, t, 0.02);
        l.upX.setTargetAtTime(ux, t, 0.02); l.upY.setTargetAtTime(uy, t, 0.02); l.upZ.setTargetAtTime(uz, t, 0.02);
      } else {
        l.setPosition(px, py, pz); l.setOrientation(fx, fy, fz, ux, uy, uz);
      }
    },
    async loadBuffer(url) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`audio: ${url} ${res.status}`);
      const data = await res.arrayBuffer();
      return (ctx ?? build()).decodeAudioData(data);
    },
    playOneShot(buffer, o = {}) {
      if (!ctx) return;
      const src = ctx.createBufferSource(); src.buffer = buffer;
      const nodes = route(src, o);
      src.onended = () => { src.disconnect(); for (const n of nodes) n.disconnect(); };
      src.start();
    },
    loop(buffer, o = {}) {
      if (!ctx) return () => {};
      const src = ctx.createBufferSource(); src.buffer = buffer; src.loop = true;
      const nodes = route(src, o);
      src.start(0, Math.random() * buffer.duration);
      return () => { src.stop(); src.disconnect(); for (const n of nodes) n.disconnect(); };
    },
  };
}
