/**
 * The brass telescope and the hunt for stars.
 *
 *   const scope = createTelescope({ camera, canvas, ... });
 *   scope.update(dt, worldSec, weather, starLevel);   // every frame, after the sky
 *   scope.apply();                                     // every frame, after the chase camera: zoom + look direction
 *
 * T (or the lens button, shown while a hidden star twinkles) raises it; Esc or T lowers it. Drag or the arrow keys look around;
 * hold the twinkling star in the reticle for 1.5 s to find it. The boat sails on with its throttle but ignores the keys meanwhile.
 * Found stars are stored globally (sails:sky) and shine in the sky for good; finishing a constellation reveals its name.
 */
import { Matrix4, Quaternion, Vector3, type PerspectiveCamera } from 'three';
import type { AudioEngine } from '../audio/engine.ts';
import { el } from '../ui/shell.ts';
import {
  TWINKLE_EVERY,
  constellation,
  starCount,
  twinkleAt,
  twinkleEnv,
  type Constellation,
} from './constellations.ts';
import { addFind, currentK, foundMask, saveSky, skyViews, slotState, type SkyFind, type SkyLog } from './skylog.ts';
import { WORLD_EPOCH_MS } from '../world/clock.ts';
import type { SkyStars } from './skystars.ts';
import type { Weather } from './weather.ts';
import '../ui/telescope.css';

export interface TelescopeOptions {
  camera: PerspectiveCamera;
  canvas: HTMLElement;
  stars: SkyStars;
  audio: AudioEngine;
  log: SkyLog;
  getSeed(): number;
  /** False in debug sessions: finds stay in memory. */
  persist(): boolean;
  /** False under menus and overlays (the scope lowers itself). */
  enabled(): boolean;
  /** A star you found just now (to post it); not called for stars others found. */
  onFind?(k: number, i: number, at: number): void;
  announce(kicker: string | null, name: string, sub?: string): void;
  /** `?debug&twinkle`: a hidden star twinkles now, whatever the hour or weather. */
  forceTwinkle: boolean;
  /** `?debug&telescope=hold`: the hold progress never passes 60 % (screenshots). */
  holdAt60: boolean;
  /** `?debug&telescope=wide`: raised without the zoom, to photograph the whole sky. */
  wide: boolean;
}
export interface Telescope {
  readonly active: boolean;
  /** `aim`: swing toward the twinkling star (or the constellation) as it rises. */
  open(aim?: boolean): void;
  close(): void;
  /** The log changed under us (the server's stars were merged in): redraw, and sparkle when `fresh` stars appeared. */
  sync(fresh: number): void;
  update(dt: number, worldSec: number, weather: Weather, starLevel: number): void;
  apply(): void;
  destroy(): void;
}

const FOV_WIDE = 60,
  FOV_ZOOM = 15,
  HOLD_S = 1.5,
  RETICLE_VMIN = 0.07,
  PULSE_S = 7,
  HOVER_PX = 22;
const RING = 2 * Math.PI * 44;
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
const wrapPi = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (t: number): number => t * t * (3 - 2 * t);

const _m = new Matrix4(),
  _o = new Vector3(),
  _f = new Vector3(),
  _v = new Vector3(),
  _up = new Vector3(0, 1, 0),
  _q = new Quaternion();

type Chime = readonly [freqs: readonly number[], gap: number, gain: number];
const CHIMES = {
  hint: [[1318.5, 1760], 0.24, 0.045],
  found: [[784, 987.8, 1318.5], 0.11, 0.1],
  done: [[523.25, 659.25, 784, 1046.5, 1318.5, 1568], 0.17, 0.12],
} as const satisfies Record<string, Chime>;

/** A few soft bell notes (sine + a quiet octave) on the sfx bus. */
function chime(audio: AudioEngine, kind: keyof typeof CHIMES): void {
  const g = audio.graph();
  if (!g) return;
  const [freqs, gap, gain] = CHIMES[kind];
  freqs.forEach((hz, i) => {
    const t = g.ctx.currentTime + i * gap;
    for (const [mul, amp] of [
      [1, 1],
      [2.01, 0.2],
    ] as const) {
      const osc = g.ctx.createOscillator(),
        env = g.ctx.createGain();
      osc.frequency.value = hz * mul;
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(gain * amp, t + 0.02);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
      osc.connect(env);
      env.connect(g.sfx);
      osc.start(t);
      osc.stop(t + 1.9);
    }
  });
}

const SVG = 'http://www.w3.org/2000/svg';
function svgEl(tag: string, attrs: Record<string, string>, parent?: Element): SVGElement {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent?.appendChild(e);
  return e;
}

export function createTelescope(o: TelescopeOptions): Telescope {
  const { camera, log } = o;
  let active = false,
    k = 0, // 0..1 zoom, eased toward the target
    yaw = 0,
    pitch = 0.4,
    tYaw = 0,
    tPitch = 0.4,
    aiming = false,
    progress = 0,
    shownProgress = -1,
    pulse = 0,
    hintIdx = -1,
    suppressSlot = -1,
    kIdx = -1,
    cur: Constellation | null = null,
    mask = 0,
    lastGx = -9999,
    lastGy = -9999,
    glintOn = false;
  const held = new Set<string>();

  // --- DOM ---
  const root = el('div', 'ts');
  root.setAttribute('aria-hidden', 'true');
  const lens = el('div', 'ts-lens'),
    brass = el('div', 'ts-ring'),
    ret = svgEl('svg', { viewBox: '-50 -50 100 100', class: 'ts-reticle' }) as SVGSVGElement;
  svgEl('circle', { r: '44', class: 'ts-ret-base' }, ret);
  const arc = svgEl(
    'circle',
    { r: '44', class: 'ts-ret-arc', 'stroke-dasharray': String(RING), 'stroke-dashoffset': String(RING) },
    ret,
  );
  for (const [x1, y1, x2, y2] of [
    [0, -34, 0, -22],
    [0, 22, 0, 34],
    [-34, 0, -22, 0],
    [22, 0, 34, 0],
  ] as const)
    svgEl('line', { x1: String(x1), y1: String(y1), x2: String(x2), y2: String(y2), class: 'ts-tick' }, ret);
  svgEl('circle', { r: '1.4', class: 'ts-dot' }, ret);
  const spark = el('div', 'ts-spark');
  for (let i = 0; i < 10; i++) {
    const s = el('i');
    s.style.setProperty('--a', `${(i * 36).toFixed(0)}deg`);
    spark.appendChild(s);
  }
  const glint = el('div', 'ts-glint');
  glint.appendChild(el('span', 'ts-glint-arrow'));
  glint.appendChild(el('span', 'ts-glint-star'));
  root.append(lens, brass, ret, spark, glint);
  document.body.appendChild(root);

  const close = el('button', 'ts-close', 'Lower the telescope');
  close.type = 'button';
  close.addEventListener('click', () => api.close());
  close.addEventListener('pointerdown', (e) => e.stopPropagation());
  const btn = el('button', 'ts-btn');
  btn.type = 'button';
  btn.hidden = true;
  btn.setAttribute('aria-label', 'A star is twinkling. Use the telescope (T)');
  const bi = svgEl('svg', { viewBox: '0 0 24 24', class: 'ts-btn-ico', 'aria-hidden': 'true' }, btn);
  svgEl('path', { d: 'M3 15 15 6l3 5L6 20zM16 5l3-1 2 4-3 1M8 21l-2 2M12 19l3 4', class: 'ts-btn-path' }, bi);
  btn.append(el('span', 'ts-btn-t', 'Telescope'), el('kbd', 'ts-btn-k', 'T'));
  btn.addEventListener('click', () => api.open(true));
  btn.addEventListener('pointerdown', (e) => e.stopPropagation());
  const live = el('p', 'ts-live');
  live.setAttribute('role', 'status');
  live.setAttribute('aria-live', 'polite');
  document.body.append(close, btn, live);

  // --- the current constellation ---
  function syncCurrent(): void {
    const kk = currentK(log, o.getSeed());
    if (kk !== kIdx || !cur) {
      kIdx = kk;
      cur = constellation(kk, o.getSeed());
    }
    mask = foundMask(log, kk, o.getSeed());
  }
  const refreshSky = (): void => o.stars.setFound(skyViews(log, o.getSeed()));
  syncCurrent();
  refreshSky();

  // dir -> yaw/pitch targets (shortest way round in yaw)
  function aimAt(x: number, y: number, z: number): void {
    tYaw = yaw + wrapPi(Math.atan2(x, z) - yaw);
    tPitch = clamp(Math.asin(y), 0.02, 1.45);
  }
  function aimTarget(): void {
    if (!cur) return;
    const s = hintIdx >= 0 ? cur.stars[hintIdx]! : null;
    if (s) return aimAt(s.x, s.y, s.z);
    let x = 0,
      y = 0,
      z = 0;
    for (const t of cur.stars) {
      x += t.x;
      y += t.y;
      z += t.z;
    }
    aimAt(x, y, z);
  }

  function onFound(i: number, worldSec: number): void {
    if (!cur) return;
    const at = WORLD_EPOCH_MS + Math.round(worldSec * 1000), // world time, like the server's judge
      first = addFind(log, cur.k, i, at, o.getSeed());
    if (!first) return;
    if (o.persist()) saveSky(log);
    o.onFind?.(cur.k, i, at);
    suppressSlot = Math.floor(worldSec / TWINKLE_EVERY);
    const before = cur,
      n = starCount(before.k, o.getSeed());
    syncCurrent();
    refreshSky();
    hintIdx = -1;
    progress = 0;
    spark.classList.remove('go');
    spark.getBoundingClientRect(); // restart the burst
    spark.classList.add('go');
    let total = 0;
    for (let m = foundMask(log, before.k, o.getSeed()); m; m &= m - 1) total++;
    if (total >= n) {
      pulse = 1;
      chime(o.audio, 'done');
      o.announce('Constellation complete', before.name, `Its ${n} stars are yours now. A new one waits in the dark.`);
      live.textContent = `Constellation complete: ${before.name}`;
    } else {
      chime(o.audio, 'found');
      o.announce('A star found', `${total} of ${n}`, 'A new shape is taking form');
      live.textContent = `Star found. ${total} of ${n}.`;
    }
  }

  // --- hover: "found by X · date" for the found star under the pointer (the scope is the only place the mouse looks around freely) ---
  const tip = el('p', 'ts-tip');
  tip.hidden = true;
  document.body.appendChild(tip);
  const dateOf = (at: number): string =>
    new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const shapes = new Map<number, Constellation>();
  let starsUp = false; // the sky is dark and clear enough to see them (set per frame)
  function hover(px: number, py: number): void {
    if (!starsUp) {
      tip.hidden = true;
      return;
    }
    let best: SkyFind | null = null,
      bd = HOVER_PX * HOVER_PX;
    camera.updateMatrixWorld();
    const th = Math.tan((camera.fov * Math.PI) / 360),
      ax = th * camera.aspect;
    for (const f of log.finds) {
      let c = shapes.get(f.k);
      if (!c) shapes.set(f.k, (c = constellation(f.k, o.getSeed())));
      const s = c.stars[f.i];
      if (!s) continue;
      _v.set(s.x, s.y, s.z).transformDirection(camera.matrixWorldInverse);
      if (_v.z > -1e-4) continue;
      const dx = (innerWidth / 2) * (1 + _v.x / -_v.z / ax) - px,
        dy = (innerHeight / 2) * (1 - _v.y / -_v.z / th) - py,
        d = dx * dx + dy * dy;
      if (d < bd) {
        bd = d;
        best = f;
      }
    }
    tip.hidden = best === null;
    if (!best) return;
    tip.textContent = `found by ${best.by === undefined ? 'you' : best.by || 'a fellow sailor'} · ${dateOf(best.at)}`;
    tip.style.transform = `translate(${px.toFixed(0)}px, ${(py - 28).toFixed(0)}px) translate(-50%, -100%)`;
  }

  // --- input ---
  const down = (e: PointerEvent): void => {
    if (!active) return;
    o.canvas.setPointerCapture(e.pointerId);
    drag = true;
  };
  let drag = false;
  const move = (e: PointerEvent): void => {
    if (!drag && e.buttons === 0 && (active || o.enabled())) hover(e.clientX, e.clientY);
    if (!active || !drag) return;
    const per = ((camera.fov * Math.PI) / 180 / Math.max(1, innerHeight)) * 1.1;
    tYaw -= e.movementX * per;
    tPitch = clamp(tPitch + e.movementY * per, 0.02, 1.45);
    aiming = false;
    tip.hidden = true;
  };
  const up = (): void => void (drag = false);
  const wheel = (e: WheelEvent): void => {
    if (active) e.preventDefault();
  };
  o.canvas.addEventListener('pointerdown', down);
  o.canvas.addEventListener('pointermove', move);
  o.canvas.addEventListener('pointerup', up);
  o.canvas.addEventListener('pointercancel', up);
  o.canvas.addEventListener('wheel', wheel, { passive: false });
  const onKey = (e: KeyboardEvent): void => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (e.code === 'KeyT' && !e.repeat && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (active) {
        e.preventDefault();
        api.close();
      } else if (o.enabled()) {
        e.preventDefault();
        api.open(true);
      }
      return;
    }
    if (!active) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation(); // the pause menu must not see this Esc
      api.close();
    } else if (e.code.startsWith('Arrow')) {
      e.preventDefault();
      held.add(e.code);
      aiming = false;
    }
  };
  const onKeyUp = (e: KeyboardEvent): void => void held.delete(e.code);
  const onBlur = (): void => held.clear();
  addEventListener('keydown', onKey, true);
  addEventListener('keyup', onKeyUp);
  addEventListener('blur', onBlur);

  // The edge glint, placed after the camera is final for the frame: points toward the twinkle when it is off screen.
  function place(): void {
    // the edge glint: points toward the twinkle when it is off screen (or always, in the scope)
    let show = false;
    if (glintOn && cur && hintIdx >= 0) {
      const s = cur.stars[hintIdx]!;
      camera.updateMatrixWorld();
      _v.set(s.x, s.y, s.z).transformDirection(camera.matrixWorldInverse);
      const th = Math.tan((camera.fov * Math.PI) / 360),
        ax = th * camera.aspect,
        inFront = _v.z < -1e-4,
        nx = inFront ? _v.x / -_v.z / ax : 0,
        ny = inFront ? _v.y / -_v.z / th : 0;
      if (!inFront || Math.abs(nx) > 0.9 || Math.abs(ny) > 0.88) {
        const ang = Math.atan2(_v.y, _v.x),
          ca = Math.cos(ang),
          sa = Math.sin(ang),
          m = Math.min(0.9 / Math.max(Math.abs(ca), 1e-4), 0.86 / Math.max(Math.abs(sa), 1e-4)),
          gx = (innerWidth / 2) * (1 + ca * m),
          gy = (innerHeight / 2) * (1 - sa * m);
        if (Math.abs(gx - lastGx) + Math.abs(gy - lastGy) > 0.5) {
          lastGx = gx;
          lastGy = gy;
          glint.style.transform = `translate(${gx.toFixed(1)}px, ${gy.toFixed(1)}px)`;
          glint.style.setProperty('--rot', `${(-ang).toFixed(3)}rad`);
        }
        show = true;
      }
    }
    glint.classList.toggle('on', show);
  }

  const api: Telescope = {
    get active() {
      return active;
    },
    open(aim = true) {
      if (active || !o.enabled()) return;
      active = true;
      camera.getWorldDirection(_f);
      yaw = tYaw = Math.atan2(_f.x, _f.z);
      pitch = tPitch = clamp(Math.asin(_f.y), 0.02, 1.45);
      tPitch = Math.max(tPitch, 0.45);
      aiming = aim;
      if (aim) aimTarget();
      root.classList.add('on');
      close.classList.add('on');
      live.textContent = 'Telescope raised. Look around with the mouse or arrow keys; Escape lowers it.';
    },
    sync(fresh) {
      syncCurrent();
      refreshSky();
      if (fresh > 0) pulse = Math.max(pulse, 0.3); // a gentle sparkle: someone else lit a star
    },
    close() {
      if (!active) return;
      tip.hidden = true;
      active = false;
      drag = false;
      held.clear();
      progress = 0;
      root.classList.remove('on');
      close.classList.remove('on');
    },
    update(dt, worldSec, weather, starLevel) {
      if (active && !o.enabled()) api.close();
      const c = cur!; // changes only in onFound
      // the hint: which hidden star twinkles now
      let env = o.forceTwinkle ? 1 : twinkleEnv(worldSec),
        idx = -1;
      if (env > 0 && Math.floor(worldSec / TWINKLE_EVERY) !== suppressSlot) {
        if (o.forceTwinkle) {
          for (let i = 0; i < c.stars.length && idx < 0; i++) if (!((mask >> i) & 1)) idx = i;
        } else {
          // judged against the mask at the slot start, and one find per slot for everyone (the server's rule)
          const st = slotState(log, c.k, o.getSeed(), Math.floor(worldSec / TWINKLE_EVERY));
          if (!st.used) idx = twinkleAt(worldSec, c, st.mask, weather);
        }
      }
      if (idx < 0) env = 0;
      if (idx !== hintIdx) {
        if (idx >= 0 && hintIdx < 0 && o.enabled() && starLevel * (1 - Math.min(1, weather.grey * 1.2)) > 0.2)
          chime(o.audio, 'hint');
        hintIdx = idx;
        o.stars.setHint(idx >= 0 ? c.stars[idx]! : null);
        if (idx >= 0) live.textContent = 'A star is twinkling in the sky. Press T for the telescope.';
      }
      const bright = starLevel * (1 - Math.min(1, weather.grey * 1.2));
      starsUp = bright > 0.2;
      if (!starsUp) tip.hidden = true;
      const playing = o.enabled();
      btn.hidden = !(hintIdx >= 0 && playing && !active && bright > 0.2);

      // zoom, look
      const kTo = active ? 1 : 0;
      k += (kTo - k) * (o.forceTwinkle ? 1 : 1 - Math.exp(-dt * 5)); // debug: no ease, slow headless frames
      if (Math.abs(kTo - k) < 0.002) k = kTo;
      if (active) {
        const rate = ((camera.fov * Math.PI) / 180) * 0.6 * dt;
        const dx = (held.has('ArrowRight') ? 1 : 0) - (held.has('ArrowLeft') ? 1 : 0),
          dy = (held.has('ArrowUp') ? 1 : 0) - (held.has('ArrowDown') ? 1 : 0);
        tYaw += dx * rate;
        tPitch = clamp(tPitch + dy * rate, 0.02, 1.45);
        if (aiming) aimTarget();
        const a = o.forceTwinkle && aiming ? 1 : 1 - Math.exp(-dt * (aiming ? 2.2 : 14)); // debug: no swing, slow headless frames
        yaw += (tYaw - yaw) * a;
        pitch += (tPitch - pitch) * a;
      }
      pulse = Math.max(0, pulse - dt / PULSE_S);
      o.stars.update(camera, bright, env, ease(k), pulse * pulse * (3 - 2 * pulse));

      // hold the star in the reticle
      let p = progress;
      if (active && hintIdx >= 0 && k > 0.9 && bright > 0.2) {
        const s = c.stars[hintIdx]!;
        _f.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
        const rpx = RETICLE_VMIN * Math.min(innerWidth, innerHeight),
          cosR = Math.cos(Math.atan((rpx / (innerHeight / 2)) * Math.tan((camera.fov * Math.PI) / 360)));
        if (_f.x * s.x + _f.y * s.y + _f.z * s.z >= cosR) p += dt / HOLD_S;
        else p = Math.max(0, p - dt / HOLD_S);
        if (o.holdAt60) p = Math.min(p, 0.6);
        progress = p;
        if (p >= 1) onFound(hintIdx, worldSec);
      } else if (progress > 0) progress = p = Math.max(0, p - dt / HOLD_S);
      const q = Math.round(progress * 100);
      if (q !== shownProgress) {
        shownProgress = q;
        arc.setAttribute('stroke-dashoffset', String(RING * (1 - q / 100)));
        ret.classList.toggle('hot', q > 0);
      }

      glintOn = hintIdx >= 0 && playing && bright > 0.2 && !(active && progress > 0);
    },
    apply() {
      applyView();
      place();
    },
    destroy() {
      removeEventListener('keydown', onKey, true);
      removeEventListener('keyup', onKeyUp);
      removeEventListener('blur', onBlur);
      o.canvas.removeEventListener('pointerdown', down);
      o.canvas.removeEventListener('pointermove', move);
      o.canvas.removeEventListener('pointerup', up);
      o.canvas.removeEventListener('pointercancel', up);
      o.canvas.removeEventListener('wheel', wheel);
      root.remove();
      close.remove();
      btn.remove();
      live.remove();
      tip.remove();
    },
  };
  function applyView(): void {
    if (k <= 0) {
      if (camera.fov !== FOV_WIDE) {
        camera.fov = FOV_WIDE;
        camera.updateProjectionMatrix();
      }
      return;
    }
    const e = ease(k),
      fov = o.wide ? FOV_WIDE : FOV_WIDE + (FOV_ZOOM - FOV_WIDE) * e;
    _m.lookAt(
      _o.set(0, 0, 0),
      _f.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)),
      _up,
    );
    _q.setFromRotationMatrix(_m);
    camera.quaternion.slerp(_q, e);
    if (Math.abs(camera.fov - fov) > 1e-3) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }
  return api;
}
