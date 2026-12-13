/**
 * City audio: themed town music (one streamed element on the MUSIC bus) + crowd chatter loop (AMBIENCE bus), both HRTF-panned at
 * the nearest city's centre with gain driven by our own distance curves (rolloffFactor 0). `near` tells the music director to hush.
 * `update(dt, wx, wz, ox, oz, night)` every frame (no allocations; work runs at 10 Hz). Local coords = world - origin, like ambience.ts.
 */
import { catalog } from '../assets/catalog.ts';
import { nearestCity, type NearestCity } from '../world/query.ts';
import type { AudioEngine } from './engine.ts';
import type { FestiveNear } from '../render/festive.ts';
import { HUSH_RANGE, bonfireGain, chatterGain, cityMusicGain, fireworksGain } from './mix.ts';

const TICK = 0.1;
const SWAP = 1.2; // s to fade the old source out before the next one starts
const TC = 0.25;
const TUNE_GAIN = 0.85;
/** Festive variant: the town music's high shelf lifts (brighter) and the crowd gets louder. */
const FEST_SHELF_DB = 6,
  FEST_CHATTER = 1.7;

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

/** One looping buffer panned at a point (crowd chatter, bonfire). `tick('')` fades it out and releases it after SWAP. */
function createBed(audio: AudioEngine): {
  tick(url: string, gain: number, dt: number, ctx: AudioContext, bus: GainNode, x: number, z: number): void;
} {
  const buffers = new Map<string, AudioBuffer>();
  let cur: { src: AudioBufferSourceNode; g: GainNode; p: PannerNode } | null = null,
    curUrl = '',
    loading = '',
    swap = -1;
  function release(): void {
    if (cur) {
      cur.src.stop();
      cur.src.disconnect();
      cur.g.disconnect();
      cur.p.disconnect();
      cur = null;
    }
    curUrl = '';
    swap = -1;
  }
  function start(url: string, ctx: AudioContext, bus: GainNode): void {
    const buf = buffers.get(url);
    if (!buf) {
      if (loading === url) return;
      loading = url;
      audio
        .loadBuffer(url)
        .then((b) => buffers.set(url, b))
        .catch(() => {})
        .finally(() => {
          loading = '';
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
    curUrl = url;
  }
  return {
    tick(url, gain, dt, ctx, bus, x, z) {
      const t = ctx.currentTime;
      if (url !== curUrl && curUrl !== '') {
        cur?.g.gain.setTargetAtTime(0, t, 0.3);
        swap = swap < 0 ? SWAP : swap - dt;
        if (swap <= 0) release();
      } else if (url !== '' && url === curUrl && cur) {
        swap = -1;
        cur.g.gain.setTargetAtTime(gain, t, TC);
        setPos(cur.p, x, z, t);
      } else if (url !== '') start(url, ctx, bus);
    },
  };
}

export interface CityAudio {
  /** `fest`: the nearest celebrating city (festive music, louder crowd, fireworks and bonfire), null/inactive when none. */
  update(dt: number, wx: number, wz: number, ox: number, oz: number, night: number, fest?: FestiveNear | null): void;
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
  // chatter, bonfire (loops) and fireworks (one-shots)
  const chatter = createBed(audio),
    fire = createBed(audio);
  const fwBuf: { b: AudioBuffer | null; loading: boolean } = { b: null, loading: false };
  let fwNext = 0,
    fwPan: PannerNode | null = null,
    fest: FestiveNear | null = null,
    shelf: BiquadFilterNode | null = null,
    shelfDb = 0;

  function ensureMusic(ctx: AudioContext, bus: GainNode): HTMLAudioElement {
    if (el) return el;
    el = new Audio();
    el.loop = true;
    el.preload = 'auto';
    mGain = ctx.createGain();
    mGain.gain.value = 0;
    mPan = panner(ctx);
    shelf = ctx.createBiquadFilter();
    shelf.type = 'highshelf';
    shelf.frequency.value = 3200;
    shelf.gain.value = 0;
    ctx.createMediaElementSource(el).connect(shelf);
    shelf.connect(mGain);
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

    // ---- festive variant of the music: brighter high shelf, a bigger crowd
    const feast = found && fest !== null && fest.active && fest.id === near.id;
    if (shelf) {
      shelfDb += ((feast ? FEST_SHELF_DB : 0) - shelfDb) * Math.min(1, dt * 0.8);
      shelf.gain.setTargetAtTime(shelfDb, t, 0.2);
    }

    // ---- chatter (only close in; day recordings by day, the evening one at night)
    let wantC = '';
    if (found && chatterGain(near.dist) > 0) {
      const ch = catalog.town.chatter;
      let h = 0;
      for (let i = 0; i < near.id.length; i++) h = (h * 31 + near.id.charCodeAt(i)) | 0;
      wantC = evening || feast ? ch.evening : (ch.day[Math.abs(h) % ch.day.length] ?? '');
    }
    chatter.tick(
      wantC,
      chatterGain(near.dist) * (feast ? FEST_CHATTER : 1),
      dt,
      ctx,
      gr.ambience,
      near.x - ox,
      near.z - oz,
    );

    // ---- festival sounds, from any celebrating city in range (not just the nearest music one)
    const f = fest;
    const fg = f ? bonfireGain(f.dist) : 0;
    const wantF =
      f !== null && f.active && f.sound === 'bonfire' && fg > 0 ? (catalog.audio['bonfire']?.url ?? '') : '';
    fire.tick(wantF, fg, dt, ctx, gr.ambience, f ? f.x - ox : 0, f ? f.z - oz : 0);
    if (fwPan && f) setPos(fwPan, f.x - ox, f.z - oz, t); // keeps the sound on the town when the floating origin shifts
    if (f !== null && f.active && f.sound === 'fireworks') {
      fwNext -= dt;
      const g = fireworksGain(f.dist);
      if (fwNext <= 0 && g > 0.02) {
        const b = fwBuf.b;
        if (b) {
          const src = ctx.createBufferSource(),
            gn = ctx.createGain(),
            p = panner(ctx);
          src.buffer = b;
          gn.gain.value = g;
          setPos(p, f.x - ox, f.z - oz, t);
          fwPan = p;
          src.connect(gn);
          gn.connect(p);
          p.connect(gr.ambience);
          src.onended = () => {
            src.disconnect();
            gn.disconnect();
            p.disconnect();
            if (fwPan === p) fwPan = null;
          };
          src.start(0, Math.random() * 6);
          fwNext = 12 + Math.random() * 8;
        } else if (!fwBuf.loading) {
          fwBuf.loading = true;
          audio
            .loadBuffer(catalog.audio['fireworks']!.url)
            .then((x) => void (fwBuf.b = x))
            .catch(() => {})
            .finally(() => void (fwBuf.loading = false));
        }
      }
    }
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
    update(dt, wx, wz, ox, oz, night, nearFest = null) {
      fest = nearFest;
      evening = night > 0.6 ? true : night < 0.4 ? false : evening;
      acc += dt;
      if (acc < TICK) return;
      tick(acc, wx, wz, ox, oz);
      acc = 0;
    },
  };
}
