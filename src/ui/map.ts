/** Minimap (bottom-left circle) that opens into a full pannable/zoomable map. Pure-DOM + 2D canvas. */
import './map.css';
import { insideLoop } from '../poems/path.ts';
import { CHARTS, CHART_PATHS, ICONS } from './map-icons.ts';
import { MENU_ICONS } from './shell-icons.ts';
import { CELL, islandsInCell } from '../world/gen.ts';
import { coastline } from '../world/shore.ts';
import { THEMES, type ThemeId } from '../world/themes.ts';
import type { Poems } from '../poems/poems.ts';
import {
  CABLE,
  MILE,
  headingAngle,
  latLong,
  lerpView,
  scaleStep,
  toScreen,
  toWorld,
  zoomAt,
  type MapView,
  type Pt,
} from './mapview.ts';

export interface MapCity {
  id: string | number;
  name: string;
  theme: ThemeId;
  x: number;
  z: number;
}

/** A chart mark; `r` (m) is an optional radius. */
export interface MapMark {
  id: string;
  x: number;
  z: number;
  r?: number;
}
export type MapLayer = 'first' | 'visited' | 'others' | 'ghost' | 'reveal';

interface LegendEntry {
  layer: MapLayer;
  label: string;
  svg: string;
}
const svg = (inner: string): string =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
const LEGEND: readonly LegendEntry[] = [
  { layer: 'first', label: 'First to discover', svg: svg(`<path d="${CHART_PATHS.star}"/>`) },
  { layer: 'visited', label: 'Visited', svg: svg('<circle cx="12" cy="12" r="5" fill="currentColor"/>') },
  { layer: 'others', label: 'Found by others', svg: svg('<circle cx="12" cy="12" r="6" stroke-dasharray="3 3.5"/>') },
  { layer: 'ghost', label: 'Light sighted', svg: svg(`<path d="${CHART_PATHS.lighthouse}" opacity=".55"/>`) },
  {
    layer: 'reveal',
    label: 'Revealed',
    svg: svg('<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8" opacity=".5"/>'),
  },
];

export interface SailsMap {
  /** Replaces one layer's marks. `first` and `others` stay empty until the shared map exists. */
  setMarks(layer: MapLayer, list: readonly MapMark[]): void;
  setCities(list: readonly MapCity[]): void;
  /** Poem legs; read each frame (the arrays only change with `version`). */
  setPoems(src: Pick<Poems, 'legs' | 'areas'>): void;
  addCity(c: MapCity): void;
  /** Opens the full map (animated) as soon as the game is playing; call right after resuming. */
  open(): void;
  /** Starts closing; returns true if the map was open. */
  close(): boolean;
  /** True while the full map is open or opening. */
  readonly isOpen: boolean;
  update(playing: boolean, x: number, z: number, yaw: number, speedMs: number): void;
  /** Offline (or not yet loaded): the full map says so instead of silently showing nothing. */
  setOffline(offline: boolean): void;
  /** World seed for the island outlines (clears the cache). */
  setSeed(seed: number): void;
}

const MINI_RADIUS_M = 1500;
const ANIM_MS = 450;
const ZOOM_MIN = 0.02;
const ZOOM_MAX = 0.8;
const GRID_M = MILE;
const BG = 'rgba(14,26,43,.55)';
const INK = '#0e1a2b';
const LINE = 'rgba(233,241,243,.22)';
const FOAM = '#e9f1f3';
const CAPTION = `1 cable = ${Math.round(CABLE)} m · 1 mile = ${MILE} m`;
const HALO = 'rgba(14,26,43,.45)';
const LAMP = '#ffbe6b';
const SAND_TINT = 'rgba(233,214,170,.14)';
const ISLAND_MIN_SCALE = 0.03; // px/m: below this the outlines are specks
const ISLAND_MARGIN = 200; // m: an island reaches this far outside its cell (lobes, shore wobble)
const CELL_CACHE_MAX = 4096;

interface MapIsland {
  x: number;
  z: number;
  path: Path2D;
}

const ICON_MINI = 18; // px on the minimap
const ICON_FULL = 26; // px on the full map

const DASH_OTHERS = [3, 3];
const DASH_NONE: number[] = [];
const DASH_LEG = [5, 4];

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
  const legend = document.createElement('ul');
  legend.className = 'mp-legend';
  legend.setAttribute('aria-label', 'Map legend');
  // Compass (full map only): the map is north-up, so the rose is fixed and the lamp-coloured needle turns with the boat's heading.
  const compass = document.createElement('div');
  compass.className = 'mp-compass';
  compass.setAttribute('role', 'img');
  compass.innerHTML = `<svg viewBox="-60 -60 120 120" aria-hidden="true">
    <circle r="52" class="mc-ring"/><circle r="44" class="mc-ring mc-thin"/>
    <path class="mc-ticks" d="${Array.from({ length: 32 }, (_, i) => {
      const a = (i * Math.PI) / 16,
        r0 = i % 4 === 0 ? 44 : 47;
      return `M${(Math.sin(a) * r0).toFixed(1)} ${(-Math.cos(a) * r0).toFixed(1)}L${(Math.sin(a) * 52).toFixed(1)} ${(-Math.cos(a) * 52).toFixed(1)}`;
    }).join('')}"/>
    <path class="mc-rose" d="M0-40L6-6L40 0L6 6L0 40L-6 6L-40 0L-6-6Z"/>
    <path class="mc-rose mc-half" d="M0-40L6-6L0 0ZM40 0L6 6L0 0ZM0 40L-6 6L0 0ZM-40 0L-6-6L0 0Z"/>
    <text x="0" y="-47.5" class="mc-n">N</text>
    <g class="mc-needle"><path d="M0-34L4.5 4L0 0L-4.5 4Z"/></g>
    <circle r="2.4" class="mc-hub"/></svg><p class="mc-read"><span class="mc-hdg"></span><span class="mc-pos"></span></p>`;
  const needle = compass.querySelector<SVGGElement>('.mc-needle')!;
  const hdgText = compass.querySelector('.mc-hdg')!;
  const posText = compass.querySelector('.mc-pos')!;
  const note = document.createElement('p');
  note.className = 'mp-note';
  note.hidden = true;
  note.textContent = "Offline \u2014 the chart can't be updated";
  root.append(canvas, hit, speedEl, closeBtn, legend, compass, note);
  document.body.appendChild(root);
  const ctx = canvas.getContext('2d')!;

  const marks: Record<MapLayer, readonly MapMark[]> = {
    first: [],
    visited: [],
    others: [],
    ghost: [],
    reveal: [],
  };
  let poemSrc: Pick<Poems, 'legs' | 'areas'> | null = null;
  const cities: MapCity[] = [];
  const byId = new Map<string | number, number>();

  const mini: MapView = { cx: 0, cy: 0, wx: 0, wz: 0, scale: 1 };
  const full: MapView = { cx: 0, cy: 0, wx: 0, wz: 0, scale: 0.2 };
  const cur: MapView = { cx: 0, cy: 0, wx: 0, wz: 0, scale: 1 };
  const pt: Pt = { x: 0, y: 0 };
  const pt2: Pt = { x: 0, y: 0 };
  let seed = 0;
  const cellCache = new Map<number, MapIsland[]>();
  const cellKey = (cx: number, cz: number): number => (cx + 32768) * 65536 + (cz + 32768);

  /** Cached outline paths (local metres) for one world cell. */
  function cellIslands(cx: number, cz: number): MapIsland[] {
    const key = cellKey(cx, cz);
    let l = cellCache.get(key);
    if (l) return l;
    if (cellCache.size >= CELL_CACHE_MAX) cellCache.clear();
    l = islandsInCell(cx, cz, seed).map((i) => {
      const c = coastline(i.x, i.z, i.r),
        path = new Path2D();
      path.moveTo(c[0]!, c[1]!);
      for (let j = 2; j < c.length; j += 2) path.lineTo(c[j]!, c[j + 1]!);
      path.closePath();
      return { x: i.x, z: i.z, path };
    });
    cellCache.set(key, l);
    return l;
  }
  let W = 0;
  let H = 0;
  let dpr = 1;
  let maxR = 0;
  let barY = 0; // scale bar baseline, px
  let R = 110; // minimap radius, px; set in layout() and exported as --mp-r
  // Measures env(safe-area-inset-*) in px (not readable from JS otherwise).
  const inset = document.createElement('div');
  inset.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
  document.body.appendChild(inset);
  let defaultScale = 0.2;
  let panX = 0;
  let panZ = 0;
  let panned = false;

  let progress = 0; // linear 0..1 animation time
  let target = 0; // 0 closed, 1 open
  let lastTs = 0;
  let playing = false;
  let pendingOpen = new URLSearchParams(location.search).has('map');
  let openAnimated = false;
  let lastSpeed = -1;
  let needleDeg = 0; // unwrapped needle angle, so the CSS transition turns the short way
  let wasClosed = false;
  let clipDirty = true;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  function layout(): void {
    W = window.innerWidth;
    H = window.innerHeight;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    R = Math.min(W, H) < 600 ? 70 : 110;
    document.documentElement.style.setProperty('--mp-r', `${R}px`);
    mini.scale = R / MINI_RADIUS_M;
    const cs = getComputedStyle(inset);
    const left = Math.min(40, Math.max(16, W * 0.03)) + (parseFloat(cs.paddingLeft) || 0);
    const bottom = Math.min(32, Math.max(14, H * 0.03)) + (parseFloat(cs.paddingBottom) || 0);
    // narrow screens: bar at top centre, below the close button and offline note (bottom corners are busy)
    barY = W < 660 ? (parseFloat(cs.paddingTop) || 0) + Math.min(32, Math.max(14, H * 0.03)) + 98 : H - bottom; // 98 = note top 48 + note ~22 + gap 10 + bar label 18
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

  const onScreen = (m: Pt, pad: number): boolean => m.x > -pad && m.y > -pad && m.x < W + pad && m.y < H + pad;

  // Dashed ring at (m.x, m.y); `r` px.
  function ring(m: Pt, r: number, dash: number[]): void {
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash(DASH_NONE);
  }

  /** Positions a 24x24 icon on mark `m` at scale `k` (transform set); false when it is off screen. */
  function iconPlace(v: MapView, m: MapMark, k: number): boolean {
    toScreen(v, m.x, m.z, pt);
    if (!onScreen(pt, 16)) return false;
    ctx.setTransform(dpr * k, 0, 0, dpr * k, (pt.x - 12 * k) * dpr, (pt.y - 12 * k) * dpr);
    return true;
  }

  /** Adds the interleaved x,z world points `p` to the current path. */
  function tracePts(v: MapView, p: Float32Array): void {
    for (let j = 0; j < p.length; j += 2) {
      toScreen(v, p[j]!, p[j + 1]!, pt);
      if (j === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    }
  }

  // Poems: each leg's wandering path in its theme's stamp ink, dashed; width/alpha vary a little per leg (stable: from the leg's end point).
  function drawPoems(v: MapView, src: Pick<Poems, 'legs' | 'areas'>): void {
    ctx.lineCap = 'round';
    ctx.setLineDash(DASH_LEG);
    // Search circles of current poem steps (plus the 2-cable loop when the boat is inside either loop; the inner one can poke out of the big one): faint wash plus a dashed rim; culled by the loop's centre (midpoint of two opposite points; 0.65 mile leaves headroom over the 0.6 worst case).
    const areas = src.areas(),
      reach = 0.65 * MILE * v.scale;
    for (let i = 0; i < areas.length; i++) {
      const a = areas[i]!,
        p = a.pts;
      const o = p.length / 2; // index of the point opposite the first
      toScreen(v, (p[0]! + p[o]!) / 2, (p[1]! + p[o + 1]!) / 2, pt);
      if (!onScreen(pt, reach)) continue;
      ctx.beginPath();
      tracePts(v, p);
      ctx.closePath();
      ctx.fillStyle = ctx.strokeStyle = THEMES[a.theme].stamp.ink;
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = 0.1;
      ctx.fill();
      ctx.globalAlpha = 0.6;
      ctx.stroke();
      if (insideLoop(p, boatX, boatZ) || insideLoop(a.inner, boatX, boatZ)) {
        ctx.beginPath();
        tracePts(v, a.inner);
        ctx.closePath();
        ctx.globalAlpha = 0.1;
        ctx.fill();
        ctx.globalAlpha = 0.6;
        ctx.stroke();
      }
    }
    const legs = src.legs();
    for (let i = 0; i < legs.length; i++) {
      const l = legs[i]!;
      const p = l.pts;
      if (p.length < 4) continue;
      const h = Math.abs(Math.floor(p[p.length - 2]! * 0.37 + p[p.length - 1]! * 0.61));
      ctx.strokeStyle = THEMES[l.theme].stamp.ink;
      ctx.lineWidth = 1.5 + ((h * 7) % 5) * 0.1;
      ctx.globalAlpha = 0.6 + ((h * 3) % 4) * 0.03;
      ctx.beginPath();
      tracePts(v, p);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
    ctx.setLineDash(DASH_NONE);
    ctx.globalAlpha = 1;
  }

  // Faint sand fill + foam line for every island; `rad` px is the visible radius around the view centre.
  function drawIslands(v: MapView, rad: number): void {
    const s = v.scale;
    if (s < ISLAND_MIN_SCALE) return;
    toWorld(v, Math.max(0, v.cx - rad), Math.max(0, v.cy - rad), pt);
    toWorld(v, Math.min(W, v.cx + rad), Math.min(H, v.cy + rad), pt2);
    const x0 = Math.floor((pt.x - ISLAND_MARGIN) / CELL),
      x1 = Math.floor((pt2.x + ISLAND_MARGIN) / CELL),
      z0 = Math.floor((pt.y - ISLAND_MARGIN) / CELL),
      z1 = Math.floor((pt2.y + ISLAND_MARGIN) / CELL);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > CELL_CACHE_MAX) return; // would thrash the cache every frame
    ctx.fillStyle = SAND_TINT;
    ctx.strokeStyle = FOAM;
    ctx.lineWidth = 1 / s;
    ctx.globalAlpha = 0.8;
    for (let cz = z0; cz <= z1; cz++)
      for (let cx = x0; cx <= x1; cx++) {
        const l = cellIslands(cx, cz);
        for (let i = 0; i < l.length; i++) {
          const o = l[i]!;
          toScreen(v, o.x, o.z, pt);
          if (!onScreen(pt, 120 * s + 4)) continue;
          ctx.setTransform(dpr * s, 0, 0, dpr * s, pt.x * dpr, pt.y * dpr);
          ctx.fill(o.path);
          ctx.stroke(o.path);
        }
      }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
  }

  // Area marks and ghosts sit under the city icons.
  function drawUnder(v: MapView, k: number): void {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = LAMP;
    if (poemSrc) drawPoems(v, poemSrc);
    let list = marks.ghost;
    for (let i = 0; i < list.length; i++) {
      if (!iconPlace(v, list[i]!, k)) continue;
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = FOAM;
      ctx.lineWidth = 2;
      ctx.stroke(CHARTS.lighthouse);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    // reveal: a soft pulsing ring that settles
    list = marks.reveal;
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 700);
    ctx.strokeStyle = LAMP;
    for (let i = 0; i < list.length; i++) {
      const o = list[i]!;
      toScreen(v, o.x, o.z, pt);
      const r = Math.max(10, (o.r ?? 120) * v.scale);
      if (!onScreen(pt, r)) continue;
      ctx.globalAlpha = 0.35 + 0.35 * pulse;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = LAMP;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
  }

  // Badges on top of the city icons: visited dot, first-discoverer star, found-by-others ring.
  function drawOver(v: MapView, k: number): void {
    const off = 12 * k;
    ctx.lineWidth = 1.5;
    let list = marks.visited;
    ctx.fillStyle = LAMP;
    for (let i = 0; i < list.length; i++) {
      toScreen(v, list[i]!.x, list[i]!.z, pt);
      if (!onScreen(pt, 24)) continue;
      ctx.beginPath();
      ctx.arc(pt.x + off, pt.y - off, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    list = marks.others;
    ctx.strokeStyle = LAMP;
    for (let i = 0; i < list.length; i++) {
      const m = list[i]!;
      toScreen(v, m.x, m.z, pt);
      if (!onScreen(pt, 24)) continue;
      const hasIcon = cities.some((c) => c.id === m.id);
      pt2.x = pt.x + (hasIcon ? off : 0);
      pt2.y = pt.y - (hasIcon ? off : 0);
      ring(pt2, (hasIcon ? 3.6 : 6.5) * (hasIcon ? 1 : k), DASH_OTHERS);
    }
    list = marks.first;
    for (let i = 0; i < list.length; i++) {
      toScreen(v, list[i]!.x, list[i]!.z, pt);
      if (!onScreen(pt, 24)) continue;
      const s = k * 0.7 * dpr;
      ctx.setTransform(s, 0, 0, s, (pt.x + off - 8 * k) * dpr, (pt.y - off - 8 * k) * dpr);
      ctx.fillStyle = LAMP;
      ctx.fill(CHARTS.star);
      ctx.strokeStyle = HALO;
      ctx.stroke(CHARTS.star);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawScaleBar(scale: number, e: number): void {
    const st = scaleStep(scale, W < 660 ? 120 : 180);
    const w = st.m * scale;
    const x0 = Math.round(W / 2 - w / 2) + 0.5;
    const y = Math.round(barY - 18) - 0.5; // bar top; caption sits on the baseline
    const h = 5;
    ctx.globalAlpha = e;
    ctx.fillStyle = FOAM;
    ctx.strokeStyle = FOAM;
    ctx.lineWidth = 1;
    const sw = w / st.ticks;
    for (let i = 0; i < st.ticks; i += 2) ctx.fillRect(x0 + i * sw, y, sw, h);
    ctx.strokeRect(x0, y, w, h);
    ctx.beginPath();
    ctx.moveTo(x0, y - 3);
    ctx.lineTo(x0, y + h + 3);
    ctx.moveTo(x0 + w, y - 3);
    ctx.lineTo(x0 + w, y + h + 3);
    ctx.stroke();
    ctx.font = '300 13px Jost, "Avenir Next", system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('0', x0 - 6, y + h);
    ctx.textAlign = 'left';
    ctx.fillText(st.label, x0 + w + 6, y + h);
    ctx.globalAlpha = 0.6 * e;
    ctx.font = '300 11px Jost, "Avenir Next", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(CAPTION, W / 2, y + h + 16);
    ctx.globalAlpha = 1;
  }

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

    ctx.globalAlpha = 1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    drawIslands(v, R + (maxR - R) * e);
    const k = (ICON_MINI + (ICON_FULL - ICON_MINI) * e) / 24;
    drawUnder(v, k);

    // cities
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
    drawOver(v, k);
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

    if (e > 0.05) drawScaleBar(v.scale, e);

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

  function buildLegend(): void {
    legend.replaceChildren();
    for (const l of LEGEND) {
      if (marks[l.layer].length === 0) continue;
      const li = document.createElement('li');
      li.className = `mp-l-${l.layer}`;
      li.innerHTML = `${l.svg}<span>${l.label}</span>`;
      legend.appendChild(li);
    }
    legend.hidden = legend.childElementCount === 0;
  }
  buildLegend();

  return {
    setOffline(offline) {
      note.hidden = !offline;
    },
    setSeed(s) {
      seed = s;
      cellCache.clear();
    },
    setMarks(layer, list) {
      marks[layer] = list;
      buildLegend();
    },
    setCities(list) {
      cities.length = 0;
      byId.clear();
      for (let i = 0; i < list.length; i++) this.addCity(list[i]!);
    },
    setPoems(src) {
      poemSrc = src;
    },
    addCity(c) {
      const i = byId.get(c.id);
      if (i === undefined) {
        byId.set(c.id, cities.length);
        cities.push(c);
      } else cities[i] = c;
    },
    get isOpen() {
      return target === 1;
    },
    open() {
      openAnimated = true;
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
      if (openAnimated) {
        openAnimated = false;
        setTarget(1);
      }
      boatX = x;
      boatZ = z;

      if (progress > 0) {
        const deg = ((Math.round((-yaw * 180) / Math.PI) % 360) + 360) % 360; // bearing: forward is (-sin yaw, -cos yaw), north is -z
        const text = `${String(deg).padStart(3, '0')}°`;
        if (hdgText.textContent !== text) {
          hdgText.textContent = text;
          needleDeg += ((((deg - needleDeg) % 360) + 540) % 360) - 180; // short way round, no spin at 359→0
          needle.style.transform = `rotate(${needleDeg}deg)`;
        }
        const pos = latLong(x, z);
        if (posText.textContent !== pos) posText.textContent = pos;
        compass.setAttribute('aria-label', `Heading ${text}, ${pos}`);
      }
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
