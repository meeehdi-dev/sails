/** Minimap (bottom-left circle) that opens into a full pannable/zoomable map. Pure-DOM + 2D canvas. */
import './map.css';
import { ICONS } from './map-icons.ts';
import { MENU_ICONS } from './shell-icons.ts';
import type { ThemeId } from '../world/themes.ts';
import { headingAngle, lerpView, toScreen, toWorld, zoomAt, type MapView, type Pt } from './mapview.ts';

export interface MapCity {
  id: string | number;
  name: string;
  theme: ThemeId;
  x: number;
  z: number;
}

export interface SailsMap {
  setCities(list: readonly MapCity[]): void;
  addCity(c: MapCity): void;
  /** Starts closing; returns true if the map was open. */
  close(): boolean;
  update(playing: boolean, x: number, z: number, yaw: number, speedMs: number): void;
}

const R = 110; // minimap radius, px (220px circle)
const MINI_RADIUS_M = 1500;
const ANIM_MS = 450;
const ZOOM_MIN = 0.02;
const ZOOM_MAX = 0.8;
const GRID_M = 1000;
const BG = 'rgba(14,26,43,.55)';
const INK = '#0e1a2b';
const LINE = 'rgba(233,241,243,.22)';
const FOAM = '#e9f1f3';
const HALO = 'rgba(14,26,43,.45)';
const LAMP = '#ffbe6b';

const ICON_MINI = 18; // px on the minimap
const ICON_FULL = 26; // px on the full map

const ease = (t: number): number => 1 - (1 - t) * (1 - t) * (1 - t);

export function createMap(): SailsMap {
  const root = document.createElement('div');
  root.className = 'mp';
  root.hidden = true;
  const canvas = document.createElement('canvas');
  const hit = document.createElement('button');
  hit.type = 'button';
  hit.className = 'mp-hit';
  hit.setAttribute('aria-label', 'Open map');
  const speedEl = document.createElement('span');
  speedEl.className = 'mp-speed';
  speedEl.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${MENU_ICONS.speed}"/></svg><span></span>`;
  const speedText = speedEl.lastElementChild!;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'mp-close';
  closeBtn.textContent = 'Close map';
  root.append(canvas, hit, speedEl, closeBtn);
  document.body.appendChild(root);
  const ctx = canvas.getContext('2d')!;

  const cities: MapCity[] = [];
  const byId = new Map<string | number, number>();

  const mini: MapView = { cx: 0, cy: 0, wx: 0, wz: 0, scale: MINI_RADIUS_M ? R / MINI_RADIUS_M : 1 };
  const full: MapView = { cx: 0, cy: 0, wx: 0, wz: 0, scale: 0.2 };
  const cur: MapView = { cx: 0, cy: 0, wx: 0, wz: 0, scale: 1 };
  const pt: Pt = { x: 0, y: 0 };
  const pt2: Pt = { x: 0, y: 0 };
  let W = 0;
  let H = 0;
  let dpr = 1;
  let maxR = 0;
  let defaultScale = 0.2;
  let panX = 0;
  let panZ = 0;
  let panned = false;

  let progress = 0; // linear 0..1 animation time
  let target = 0; // 0 closed, 1 open
  let lastTs = 0;
  let playing = false;
  let pendingOpen = new URLSearchParams(location.search).has('map');
  let lastSpeed = -1;
  let wasClosed = false;
  let clipDirty = true;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  function layout(): void {
    W = window.innerWidth;
    H = window.innerHeight;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const left = Math.min(40, Math.max(16, W * 0.03));
    const bottom = Math.min(32, Math.max(14, H * 0.03));
    mini.cx = left + R;
    mini.cy = H - bottom - R;
    full.cx = W / 2;
    full.cy = H / 2;
    maxR = Math.hypot(W, H) / 2 + 2;
    defaultScale = Math.min(W, H) / 5000;
    if (!panned) full.scale = defaultScale;
    clipDirty = true;
    wasClosed = false;
  }
  layout();
  window.addEventListener('resize', layout);

  // Soft-edged circle: solid to 72% of r on the minimap, the fade band shrinking to 0 as e -> 1 so the
  // full-screen state (r reaches the corners) matches clearMask() with no snap.
  function setMask(r: number, x: number, y: number, e: number): void {
    const m = `radial-gradient(circle at ${x}px ${y}px, #000 ${r * (0.72 + 0.28 * e)}px, transparent ${r}px)`;
    canvas.style.maskImage = m;
    canvas.style.setProperty('-webkit-mask-image', m);
  }
  function clearMask(): void {
    canvas.style.maskImage = 'none';
    canvas.style.setProperty('-webkit-mask-image', 'none');
  }

  function setTarget(t: number): void {
    if (t === target) return;
    target = t;
    root.classList.toggle('open', t === 1);
    if (reduced.matches) progress = t;
    lastTs = 0;
    clipDirty = true;
  }

  function resetView(): void {
    panX = 0;
    panZ = 0;
    panned = false;
    full.scale = defaultScale;
  }

  hit.addEventListener('click', () => {
    if (playing) setTarget(1);
  });
  closeBtn.addEventListener('click', () => setTarget(0));

  let dragId = -1;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (target !== 1 || dragId !== -1) return;
    dragId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== dragId) return;
    panX -= (e.clientX - lastX) / full.scale;
    panZ -= (e.clientY - lastY) / full.scale;
    panned = true;
    lastX = e.clientX;
    lastY = e.clientY;
  });
  const endDrag = (e: PointerEvent): void => {
    if (e.pointerId === dragId) dragId = -1;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (target !== 1) return;
      zoomAt(full, e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015), ZOOM_MIN, ZOOM_MAX);
      panX = full.wx - boatX;
      panZ = full.wz - boatZ;
      panned = true;
    },
    { passive: false },
  );

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || !playing) return;
    e.preventDefault();
    if (!e.repeat) setTarget(target === 1 ? 0 : 1);
  });

  let boatX = 0;
  let boatZ = 0;

  function draw(yaw: number, e: number): void {
    const closed = progress === 0;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (closed) {
      ctx.clearRect(mini.cx - R - 2, mini.cy - R - 2, 2 * R + 4, 2 * R + 4);
    } else {
      ctx.clearRect(0, 0, W, H);
    }
    wasClosed = closed;
    const v = cur;
    ctx.fillStyle = BG;
    if (closed) {
      ctx.fillRect(mini.cx - R, mini.cy - R, 2 * R, 2 * R);
    } else {
      ctx.fillRect(0, 0, W, H);
      // second solid-ink pass: .55 -> ~.92 total opacity as the map opens
      ctx.globalAlpha = 0.82 * e;
      ctx.fillStyle = INK;
      ctx.fillRect(0, 0, W, H);
    }

    // grid
    if (e > 0.05) {
      toWorld(v, 0, 0, pt);
      toWorld(v, W, H, pt2);
      ctx.globalAlpha = 0.5 * e;
      ctx.strokeStyle = LINE;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = Math.ceil(pt.x / GRID_M) * GRID_M; gx <= pt2.x; gx += GRID_M) {
        const sx = Math.round(v.cx + (gx - v.wx) * v.scale) + 0.5;
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, H);
      }
      for (let gz = Math.ceil(pt.y / GRID_M) * GRID_M; gz <= pt2.y; gz += GRID_M) {
        const sy = Math.round(v.cy + (gz - v.wz) * v.scale) + 0.5;
        ctx.moveTo(0, sy);
        ctx.lineTo(W, sy);
      }
      ctx.stroke();
    }

    // cities
    ctx.globalAlpha = 1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const k = (ICON_MINI + (ICON_FULL - ICON_MINI) * e) / 24;
    for (let i = 0; i < cities.length; i++) {
      const c = cities[i]!;
      toScreen(v, c.x, c.z, pt);
      if (pt.x < -16 || pt.y < -16 || pt.x > W + 16 || pt.y > H + 16) continue;
      ctx.setTransform(dpr * k, 0, 0, dpr * k, (pt.x - 12 * k) * dpr, (pt.y - 12 * k) * dpr);
      ctx.strokeStyle = HALO;
      ctx.lineWidth = 4.5;
      ctx.stroke(ICONS[c.theme]);
      ctx.strokeStyle = FOAM;
      ctx.lineWidth = 2;
      ctx.stroke(ICONS[c.theme]);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (e > 0.05) {
      ctx.globalAlpha = e * e;
      ctx.font = '300 13px Jost, "Avenir Next", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = FOAM;
      for (let i = 0; i < cities.length; i++) {
        const c = cities[i]!;
        toScreen(v, c.x, c.z, pt);
        if (pt.x < -80 || pt.y < -8 || pt.x > W + 80 || pt.y > H + 20) continue;
        ctx.fillText(c.name, pt.x, pt.y + 31);
      }
      ctx.globalAlpha = 1;
    }

    // boat
    toScreen(v, boatX, boatZ, pt);
    ctx.save();
    ctx.translate(pt.x, pt.y);
    ctx.rotate(headingAngle(yaw));
    ctx.fillStyle = LAMP;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(5.5, 7);
    ctx.lineTo(0, 3.5);
    ctx.lineTo(-5.5, 7);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  return {
    setCities(list) {
      cities.length = 0;
      byId.clear();
      for (let i = 0; i < list.length; i++) this.addCity(list[i]!);
    },
    addCity(c) {
      const i = byId.get(c.id);
      if (i === undefined) {
        byId.set(c.id, cities.length);
        cities.push(c);
      } else cities[i] = c;
    },
    close() {
      const was = target === 1;
      setTarget(0);
      return was;
    },
    update(isPlaying, x, z, yaw, speedMs) {
      if (isPlaying !== playing) {
        playing = isPlaying;
        root.hidden = !playing;
        if (!playing) {
          target = 0;
          progress = 0;
          dragId = -1;
          root.classList.remove('open');
          resetView();
          clipDirty = true;
        }
      }
      if (!playing) return;
      if (pendingOpen) {
        pendingOpen = false;
        target = 1;
        progress = 1;
        root.classList.add('open');
        clipDirty = true;
      }
      boatX = x;
      boatZ = z;

      const kn = Math.round(speedMs * 19.4); // tenths of a knot (speed × 1.94, as in debug.ts)
      if (kn !== lastSpeed) {
        lastSpeed = kn;
        speedText.textContent = `${(kn / 10).toFixed(1)} kn`;
      }

      const animating = progress !== target;
      if (animating) {
        const now = performance.now();
        const dt = lastTs === 0 ? 0 : now - lastTs;
        lastTs = now;
        progress = target === 1 ? Math.min(1, progress + dt / ANIM_MS) : Math.max(0, progress - dt / ANIM_MS);
        if (reduced.matches) progress = target;
        if (progress === 0) resetView();
      }
      // symmetric ease-out: opening decelerates into full, closing decelerates into the minimap
      const e = target === 1 ? ease(progress) : 1 - ease(1 - progress);

      mini.wx = x;
      mini.wz = z;
      full.wx = x + panX;
      full.wz = z + panZ;
      lerpView(mini, full, e, cur);

      if (animating || clipDirty) {
        if (progress === 1) clearMask();
        else setMask(R + (maxR - R) * e, cur.cx, cur.cy, e);
        clipDirty = false;
      }
      if (progress === 0 && !wasClosed) ctx.clearRect(0, 0, canvas.width, canvas.height);
      draw(yaw, e);
    },
  };
}
