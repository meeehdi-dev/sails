/** SVG stamp artwork: frame shape, city icon, handwritten name, date, hour and moon. Built from TS, no per-frame work. */
import { ICON_PATHS } from './map-icons.ts';
import { moonPath, moonName } from '../stamps/moon.ts';
import type { Laid } from '../stamps/layout.ts';
import type { StampView } from '../stamps/stamps.ts';
import { THEMES, type StampFrame } from '../world/themes.ts';

const NS = 'http://www.w3.org/2000/svg';
export const STAMP_W = 120,
  STAMP_H = 130;
const CX = 60,
  CY = 65;

const f = (n: number): string => n.toFixed(1);

function polygon(pts: [number, number][]): string {
  return `M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}Z`;
}
/** Points on an ellipse around the stamp centre. */
const ell = (a: number, rx: number, ry: number): [number, number] => [CX + Math.cos(a) * rx, CY + Math.sin(a) * ry];

/** Frame outline inside a 120x130 box. */
export function framePath(frame: StampFrame): string {
  switch (frame) {
    case 'round':
      return `M4 ${CY}a56 61 0 1 0 112 0a56 61 0 1 0-112 0Z`;
    case 'square':
      return 'M12 6H108a6 6 0 0 1 6 6V118a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6V12a6 6 0 0 1 6-6Z';
    case 'oval':
      return 'M14 65V52a46 46 0 0 1 92 0V78a46 46 0 0 1-92 0Z';
    case 'scallop': {
      const n = 18;
      let d = '';
      for (let i = 0; i <= n; i++) {
        const [x, y] = ell((i / n) * Math.PI * 2, 54, 59);
        d += i === 0 ? `M${f(x)} ${f(y)}` : `A10.6 10.6 0 0 1 ${f(x)} ${f(y)}`;
      }
      return d + 'Z';
    }
    case 'shield':
      return 'M10 8H110V68C110 100 86 118 60 126C34 118 10 100 10 68Z';
    case 'arch':
      return 'M10 124V58a50 50 0 0 1 100 0V124Z';
    case 'octagon':
      return polygon([
        [34, 5],
        [86, 5],
        [115, 34],
        [115, 96],
        [86, 125],
        [34, 125],
        [5, 96],
        [5, 34],
      ]);
    case 'hex':
      return polygon([
        [60, 4],
        [113, 34],
        [113, 96],
        [60, 126],
        [7, 96],
        [7, 34],
      ]);
    case 'cog': {
      const teeth = 14,
        pts: [number, number][] = [];
      // each tooth: root, root, tip, tip, root
      for (let t = 0; t < teeth; t++) {
        for (const [u, k] of [
          [0, 0.9],
          [0.3, 0.9],
          [0.38, 1],
          [0.62, 1],
          [0.7, 0.9],
        ] as const) {
          pts.push(ell(((t + u) / teeth) * Math.PI * 2, 57 * k, 62 * k));
        }
      }
      return polygon(pts);
    }
    case 'ticket':
      return 'M16 6H104A10 10 0 0 0 114 16V114A10 10 0 0 0 104 124H16A10 10 0 0 0 6 114V16A10 10 0 0 0 16 6Z';
  }
}

const BONUS: Record<string, { frame: StampFrame; ink: string; icon: string; title: string }> = {
  request: {
    frame: 'ticket',
    ink: '#8a3b2a',
    icon: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
    title: 'Delivery',
  },
  bottle: {
    frame: 'oval',
    ink: '#1f6f78',
    icon: 'M10 3h4v3l2 3v11a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9l2-3zM8 13h8',
    title: 'Bottle',
  },
  festival: {
    frame: 'scallop',
    ink: '#b07d12',
    icon: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6',
    title: 'Festival',
  },
  // a compass rose over a chart X: the hexagon is the only hex frame in the book
  secret: {
    frame: 'hex',
    ink: '#4a3a6b',
    icon: 'M12 3l2 7l7 2l-7 2l-2 7l-2-7l-7-2l7-2zM5 5l3 3M19 5l-3 3M5 19l3-3M19 19l-3-3',
    title: 'Secret',
  },
};

export interface StampLook {
  frame: StampFrame;
  ink: string;
  icon: string;
}
export function lookOf(s: StampView): StampLook {
  if (s.kind === 'city' && s.theme) {
    const { frame, ink } = THEMES[s.theme].stamp;
    return { frame, ink: s.ink ?? ink, icon: ICON_PATHS[s.theme] };
  }
  const b = BONUS[s.kind]!;
  return { frame: b.frame, ink: s.ink ?? b.ink, icon: b.icon };
}

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export function dateText(at: number | null): string {
  if (at === null) return 'date unknown';
  try {
    return DATE.format(at);
  } catch {
    return 'date unknown'; // out-of-range timestamps throw RangeError
  }
}
export function hourText(h: number | null): string | null {
  if (h === null) return null;
  const m = Math.floor(h * 60 + 0.5) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
/** Screen-reader sentence. */
export function stampLabel(s: StampView): string {
  const when =
    s.at === null
      ? 'date unknown'
      : `${dateText(s.at)}${s.hour !== null ? `, ${hourText(s.hour)}` : ''}${s.moon !== null ? `, ${moonName(s.moon)}` : ''}`;
  return `${s.name} stamp, ${when}`;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  text?: string,
): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

let uid = 0;

/** Usable text width (viewBox units) inside each frame at the name's baseline, and the stamp's name baseline. */
const NAME_ROOM: Record<StampFrame, number> = {
  round: 82,
  square: 86,
  oval: 74,
  scallop: 78,
  shield: 82,
  arch: 82,
  octagon: 84,
  hex: 80,
  cog: 76,
  ticket: 84,
};
/** Squeezes names wider than their frame (needs layout: call after the art is in the document). */
export function fitNames(root: Element): void {
  for (const t of root.querySelectorAll<SVGTextElement>('text.sb-name')) {
    t.removeAttribute('textLength');
    const room = Number(t.dataset.room);
    const w = t.getComputedTextLength();
    if (room > 0 && w > room) {
      t.setAttribute('textLength', String(room));
      t.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    }
  }
}

/** Rough, patchy ink: the displacement roughens the edge, the noise threshold eats holes (more with higher `ink`). */
function inkFilter(id: string, noise: number, ink: number): SVGFilterElement {
  const flt = svgEl('filter', { id, x: '-6%', y: '-6%', width: '112%', height: '112%' });
  const thr = 0.12 + ink * 0.1; // fractal noise centres on 0.5; a higher threshold removes more ink
  flt.append(
    svgEl('feTurbulence', { type: 'fractalNoise', baseFrequency: 0.9, numOctaves: 2, seed: noise, result: 'fine' }),
    svgEl('feDisplacementMap', { in: 'SourceGraphic', in2: 'fine', scale: 1.4, result: 'rough' }),
    svgEl('feTurbulence', {
      type: 'fractalNoise',
      baseFrequency: 0.055,
      numOctaves: 3,
      seed: noise + 7,
      result: 'blot',
    }),
    svgEl('feColorMatrix', {
      in: 'blot',
      type: 'matrix',
      values: `0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  14 0 0 0 ${f(-14 * thr)}`,
      result: 'mask',
    }),
    svgEl('feComposite', { in: 'rough', in2: 'mask', operator: 'in' }),
  );
  return flt;
}

export function stampSvg(s: StampView, w: Pick<Laid<never>, 'ink' | 'noise'>): SVGSVGElement {
  const look = lookOf(s);
  const id = `sb-ink-${uid++}`;
  const svg = svgEl('svg', { viewBox: `-4 -4 ${STAMP_W + 8} ${STAMP_H + 8}`, class: 'sb-art', 'aria-hidden': 'true' });
  const defs = svgEl('defs', {});
  defs.appendChild(inkFilter(id, w.noise, w.ink));
  const g = svgEl('g', { fill: look.ink, stroke: look.ink, class: 'sb-ink' });
  // Only the frame and icon get patchy ink; text stays whole so every glyph reads.
  const art = svgEl('g', { filter: `url(#${id})` });
  const frame = framePath(look.frame);
  art.append(
    svgEl('path', { d: frame, fill: 'none', 'stroke-width': 3.2, 'stroke-linejoin': 'round' }),
    svgEl('path', {
      d: frame,
      fill: 'none',
      'stroke-width': 1,
      transform: `translate(${CX} ${CY}) scale(.9) translate(${-CX} ${-CY})`,
      'stroke-linejoin': 'round',
    }),
  );
  const tf = `translate(${CX} ${CY}) scale(.9) translate(${-CX} ${-CY})`;
  const body = svgEl('g', { transform: tf });
  const icon = svgEl('g', { transform: tf });
  icon.append(
    svgEl('path', {
      d: look.icon,
      fill: 'none',
      'stroke-width': 1.7,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      transform: 'translate(36 14) scale(1.9)',
    }),
  );
  const n = s.name.length;
  const nm = svgEl(
    'text',
    {
      x: CX,
      y: 84,
      'text-anchor': 'middle',
      'font-size': n <= 8 ? 23 : n <= 10 ? 20 : 17,
      class: 'sb-name',
      'data-room': NAME_ROOM[look.frame],
      stroke: 'none',
    },
    s.name,
  );
  const hr = hourText(s.hour);
  const legacy = s.at === null;
  const date = svgEl(
    'text',
    {
      x: CX,
      y: legacy ? 106 : 100,
      'text-anchor': 'middle',
      'font-size': legacy ? 15 : 13.5,
      class: 'sb-date',
      stroke: 'none',
    },
    dateText(s.at),
  );
  art.appendChild(icon);
  body.append(nm, date);
  if (hr !== null && s.moon !== null) {
    body.append(
      svgEl('text', { x: 62, y: 116, 'text-anchor': 'end', 'font-size': 13.5, class: 'sb-date', stroke: 'none' }, hr),
      svgEl('circle', { cx: 73, cy: 111.5, r: 5, fill: 'none', 'stroke-width': 0.9 }),
      svgEl('path', { d: moonPath(s.moon, 73, 111.5, 5), stroke: 'none' }),
    );
  }
  g.append(art, body);
  svg.append(defs, g);
  return svg;
}
