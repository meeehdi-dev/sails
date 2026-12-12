/**
 * City audio: themed town music (one streamed element on the MUSIC bus) + crowd chatter loop (AMBIENCE bus), both HRTF-panned at
 * the nearest city's centre with gain driven by our own distance curves (rolloffFactor 0). `near` tells the music director to hush.
 * `update(dt, wx, wz, ox, oz, night)` every frame (no allocations; work runs at 10 Hz). Local coords = world - origin, like ambience.ts.
 */
import { catalog } from '../assets/catalog.ts';
import { nearestCity, type NearestCity } from '../world/query.ts';
import type { AudioEngine } from './engine.ts';
import { HUSH_RANGE, chatterGain, cityMusicGain } from './mix.ts';

const TICK = 0.1;
const SWAP = 1.2; // s to fade the old source out before the next one starts
const TC = 0.25;
const TUNE_GAIN = 0.85;

interface Chatter {
  src: AudioBufferSourceNode;
  g: GainNode;
  p: PannerNode;
}

function setPos(p: PannerNode, x: number, z: number, t: number): void {
  if (p.positionX) {
    p.positionX.setTargetAtTime(x, t, 0.05);
    p.positionY.setTargetAtTime(2, t, 0.05);
    p.positionZ.setTargetAtTime(z, t, 0.05);
  } else p.setPosition(x, 2, z);
}

function panner(ctx: AudioContext): PannerNode {
  const p = ctx.createPanner();
  p.panningModel = 'HRTF';
  p.distanceModel = 'inverse';
  p.refDistance = 1;
  p.rolloffFactor = 0; // distance gain comes from the curves, the panner only gives direction
  return p;
}

export interface CityAudio {
  update(dt: number, wx: number, wz: number, ox: number, oz: number, night: number): void;
  /** Within HUSH_RANGE of a city: the game music hushes (also while a tune is being played). */
  readonly near: boolean;
  /** Plays a theme's town track right at the listener (a song from a bottle) for `seconds`, then fades it out. */
  play(theme: string, seconds: number): void;
}

export function createCityAudio(audio: AudioEngine): CityAudio {
  const near = { id: '', name: '', theme: 'celtic', dist: 0, x: 0, z: 0, radius: 0 } as NearestCity;
  let acc = 0;
  let isNear = false;
  let evening = false;
  let tune = '',
    tuneLeft = 0;
  // music
  let el: HTMLAudioElement | null = null,
    mGain: GainNode | null = null,
    mPan: PannerNode | null = null;
  let mUrl = '',
    mSwap = -1;
  // chatter
  const buffers = new Map<string, AudioBuffer>();
  let cur: Chatter | null = null,
    cUrl = '',
    cLoading = '',
    cSwap = -1;

  function ensureMusic(ctx: AudioContext, bus: GainNode): HTMLAudioElement {
    if (el) return el;
    el = new Audio();
    el.loop = true;
    el.preload = 'auto';
    mGain = ctx.createGain();
    mGain.gain.value = 0;
    mPan = panner(ctx);
    ctx.createMediaElementSource(el).connect(mGain);
    mGain.connect(mPan);
    mPan.connect(bus);
    return el;
  }

  function releaseMusic(): void {
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    mUrl = '';
    mSwap = -1;
  }

  function releaseChatter(): void {
    if (cur) {
      cur.src.stop();
      cur.src.disconnect();
      cur.g.disconnect();
      cur.p.disconnect();
      cur = null;
    }
    cUrl = '';
    cSwap = -1;
  }

  function startChatter(url: string, ctx: AudioContext, bus: GainNode): void {
    const buf = buffers.get(url);
    if (!buf) {
      if (cLoading === url) return;
      cLoading = url;
      audio
        .loadBuffer(url)
        .then((b) => buffers.set(url, b))
        .catch(() => {})
        .finally(() => {
          cLoading = '';
        });
      return;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = ctx.createGain();
    g.gain.value = 0;
    const p = panner(ctx);
    src.connect(g);
    g.connect(p);
    p.connect(bus);
    src.start(0, Math.random() * buf.duration);
    cur = { src, g, p };
    cUrl = url;
  }

  function tick(dt: number, wx: number, wz: number, ox: number, oz: number): void {
    const gr = audio.graph();
    if (!gr || gr.ctx.state !== 'running') return;
    const { ctx } = gr,
      t = ctx.currentTime;
    const found = nearestCity(wx, wz, near, HUSH_RANGE);
    tuneLeft -= dt;
    const tuning = tuneLeft > 0 && tune !== '';
    isNear = found || tuning;

    // ---- town music (a played tune wins over the nearest city's)
    const wantM = tuning ? tune : found ? (catalog.town.music[near.theme] ?? '') : '';
    if (wantM !== mUrl && mUrl !== '') {
      mGain?.gain.setTargetAtTime(0, t, 0.3);
      mSwap = mSwap < 0 ? SWAP : mSwap - dt;
      if (mSwap <= 0) releaseMusic();
    } else if (wantM !== '' && wantM === mUrl) {
      mSwap = -1;
      mGain!.gain.setTargetAtTime(tuning ? TUNE_GAIN : cityMusicGain(near.dist), t, TC);
      if (tuning) setPos(mPan!, wx - ox, wz - oz, t);
      else setPos(mPan!, near.x - ox, near.z - oz, t);
    } else if (wantM !== '') {
      const e = ensureMusic(ctx, gr.music);
      e.src = wantM;
      mUrl = wantM;
      e.play().catch(() => {});
    }

    // ---- chatter (only close in; day recordings by day, the evening one at night)
    let wantC = '';
    if (found && chatterGain(near.dist) > 0) {
      const ch = catalog.town.chatter;
      let h = 0;
      for (let i = 0; i < near.id.length; i++) h = (h * 31 + near.id.charCodeAt(i)) | 0;
      wantC = evening ? ch.evening : (ch.day[Math.abs(h) % ch.day.length] ?? '');
    }
    if (wantC !== cUrl && cUrl !== '') {
      cur?.g.gain.setTargetAtTime(0, t, 0.3);
      cSwap = cSwap < 0 ? SWAP : cSwap - dt;
      if (cSwap <= 0) releaseChatter();
    } else if (wantC !== '' && wantC === cUrl && cur) {
      cSwap = -1;
      cur.g.gain.setTargetAtTime(chatterGain(near.dist), t, TC);
      setPos(cur.p, near.x - ox, near.z - oz, t);
    } else if (wantC !== '') startChatter(wantC, ctx, gr.ambience);
  }

  return {
    get near() {
      return isNear;
    },
    play(theme, seconds) {
      tune = catalog.town.music[theme] ?? '';
      tuneLeft = seconds;
      acc = TICK; // react on the next update
    },
    update(dt, wx, wz, ox, oz, night) {
      evening = night > 0.6 ? true : night < 0.4 ? false : evening;
      acc += dt;
      if (acc < TICK) return;
      tick(acc, wx, wz, ox, oz);
      acc = 0;
    },
  };
}
