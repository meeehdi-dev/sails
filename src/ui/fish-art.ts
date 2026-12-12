// The 2D field-guide drawing of a fish: ink outline, a watercolour wash, fin rays, pattern marks. Built from the same
// shape as the 3D mesh (fishing/shape.ts). Pure string building (no DOM until the caller parses it).
import { fishOutline, outlineBounds, patternWeight, profile, type Fin, type Pt } from '../fishing/shape.ts';
import type { FishShape } from '../fishing/species.ts';

export interface FishArtOptions {
  /** Unique id prefix (several drawings may share a page). */
  id: string;
  /** Dark ink silhouette with a question mark: a fish not caught yet. */
  silhouette?: boolean;
  /** A pencilled measuring line under the fish. */
  ruler?: boolean;
}

const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;
const esc = (t: string): string => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const f = (n: number): string => (Math.round(n * 10) / 10).toString();
const INK = '#2a2118';
export const VIEW_W = 240,
  VIEW_H = 130;

const path = (ring: readonly Pt[], X: (x: number) => number, Y: (y: number) => number): string =>
  `M${ring.map((p) => `${f(X(p[0]))} ${f(Y(p[1]))}`).join('L')}Z`;

function finRays(fin: Fin, X: (x: number) => number, Y: (y: number) => number): string {
  let d = '';
  for (const [a, b] of fin.rays) d += `M${f(X(a[0]))} ${f(Y(a[1]))}L${f(X(b[0]))} ${f(Y(b[1]))}`;
  return d;
}

export function fishSvg(s: FishShape, label: string, o: FishArtOptions): string {
  const ol = fishOutline(s),
    b = outlineBounds(ol),
    w = b.maxX - b.minX,
    h = b.maxY - b.minY,
    boxH = o.ruler ? 98 : 112,
    k = Math.min(206 / w, boxH / h),
    cx = VIEW_W / 2 - ((b.minX + b.maxX) / 2) * k,
    cy = boxH / 2 + 8 + ((b.minY + b.maxY) / 2) * k;
  const X = (x: number): number => cx + x * k,
    Y = (y: number): number => cy - y * k;
  const [back, belly, accent] = s.palette.map(hex) as [string, string, string];
  const sil = o.silhouette === true;
  const body = path(ol.body, X, Y),
    P = o.id;
  const fins = [ol.tail, ...ol.dorsal, ol.anal, ol.pectoral];

  // pattern marks, sampled from the same function as the 3D paint
  let marks = '';
  const at = (u: number, v: number): [number, number] => {
    const p = profile(s, u);
    return [X(u - 0.5), Y(v >= 0 ? v * p.top : v * p.bot)];
  };
  if (!sil && s.pattern !== 'plain') {
    if (s.pattern === 'stripes' || s.pattern === 'bands') {
      const N = 96;
      let start = -1;
      for (let i = 0; i <= N; i++) {
        const on = i < N && patternWeight(s.pattern, (i + 0.5) / N, 0.5) > 0;
        if (on && start < 0) start = i;
        if (!on && start >= 0) {
          const x0 = X((start / N) * 1 - 0.5),
            x1 = X((i / N) * 1 - 0.5);
          // a slanted brush stroke across the whole depth of the body
          marks += `<path d="M${f(x0)} ${f(Y(b.maxY))}L${f(x1)} ${f(Y(b.maxY))}L${f(x1 - 4)} ${f(Y(b.minY))}L${f(x0 - 4)} ${f(Y(b.minY))}Z"/>`;
          start = -1;
        }
      }
    } else {
      const [nu, nv] = s.pattern === 'spots' ? [9, 5] : s.pattern === 'speckle' ? [22, 5] : [11, 3];
      for (let i = 0; i < nu; i++)
        for (let j = 0; j < nv; j++) {
          const u = (i + 0.5) / nu,
            v = (j + 0.5) / (nv / 2) - 1;
          if (patternWeight(s.pattern, u, v) <= 0) continue;
          const [px, py] = at(u, v),
            r = (s.pattern === 'spots' ? 0.3 : s.pattern === 'speckle' ? 0.11 : 0.34) * (k / nu) * 2.6;
          marks +=
            s.pattern === 'scales'
              ? `<path d="M${f(px - r)} ${f(py - r * 0.6)}Q${f(px + r * 0.5)} ${f(py)} ${f(px - r)} ${f(py + r * 0.9)}" fill="none" stroke="${INK}" stroke-opacity=".5" stroke-width="1"/>`
              : `<circle cx="${f(px)}" cy="${f(py)}" r="${f(r)}"/>`;
        }
    }
  }
  const eye = ol.eye,
    glow = !sil && s.glow > 0 ? ` filter="url(#${P}-glow)"` : '';
  // a few short hatch strokes along the back and belly: the engraver's shading
  let hatch = '';
  if (!sil)
    for (let i = 0; i < 9; i++) {
      const u = 0.18 + i * 0.075,
        [px, py] = at(u, 0.78),
        [qx, qy] = at(u - 0.02, 0.5);
      hatch += `M${f(px)} ${f(py)}L${f(qx)} ${f(qy)}`;
    }
  const ruler = o.ruler
    ? `<g stroke="#8a7452" stroke-width="1" fill="none" stroke-linecap="round"><path d="M${f(X(-0.5))} 118H${f(X(0.5))}M${f(X(-0.5))} 113v10M${f(X(0.5))} 113v10"/></g>`
    : '';
  const wash = sil ? `fill="#3a2f26" fill-opacity=".82"` : `fill="url(#${P}-g)"`;
  return (
    `<svg viewBox="0 0 ${VIEW_W} ${VIEW_H}" role="img" aria-label="${esc(label)}" xmlns="http://www.w3.org/2000/svg">` +
    `<defs>` +
    (sil
      ? ''
      : `<linearGradient id="${P}-g" x1="0" y1="0" x2="0" y2="1"><stop offset=".08" stop-color="${back}"/><stop offset=".52" stop-color="${back}"/><stop offset=".66" stop-color="${belly}"/></linearGradient>` +
        `<clipPath id="${P}-c"><path d="${body}"/></clipPath>` +
        `<filter id="${P}-glow" x="-30%" y="-40%" width="160%" height="180%"><feGaussianBlur stdDeviation="${f(2 + s.glow * 5)}" result="b"/><feFlood flood-color="${accent}" flood-opacity="${f(0.35 + s.glow * 0.4)}"/><feComposite in2="b" operator="in" result="g"/><feMerge><feMergeNode in="g"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`) +
    `</defs>` +
    `<ellipse cx="${f(VIEW_W / 2)}" cy="${f(cy + h * k * 0.5 + 3)}" rx="${f(w * k * 0.38)}" ry="2.2" fill="#6b4a2a" fill-opacity=".1"/>` +
    `<g${glow} stroke="${INK}" stroke-width="${sil ? 2.2 : 1.7}" stroke-linejoin="round" stroke-linecap="round">` +
    fins
      .map(
        (fin) =>
          `<path d="${path(fin.ring, X, Y)}" fill="${sil ? '#3a2f26' : accent}" fill-opacity="${sil ? 0.82 : 0.62}"/>` +
          (sil ? '' : `<path d="${finRays(fin, X, Y)}" fill="none" stroke-width=".7" stroke-opacity=".6"/>`),
      )
      .join('') +
    `<path d="${body}" ${wash}/>` +
    (sil
      ? ''
      : `<g clip-path="url(#${P}-c)" fill="${accent}" fill-opacity=".5" stroke="none">${marks}</g>` +
        `<path d="${hatch}" fill="none" stroke-width=".8" stroke-opacity=".28"/>` +
        `<path d="M${ol.lateral.map((p) => `${f(X(p[0]))} ${f(Y(p[1]))}`).join('L')}" fill="none" stroke-width=".7" stroke-opacity=".3" stroke-dasharray="3 2.5"/>` +
        `<path d="M${ol.gill.map((p) => `${f(X(p[0]))} ${f(Y(p[1]))}`).join('L')}" fill="none" stroke-width="1.2"/>` +
        `<path d="M${ol.mouth.map((p) => `${f(X(p[0]))} ${f(Y(p[1]))}`).join('L')}" fill="none" stroke-width="1.1"/>` +
        // redraw the body outline on top of the marks (the wash is clipped, the ink is not)
        `<path d="${body}" fill="none"/>` +
        `<circle cx="${f(X(eye.x))}" cy="${f(Y(eye.y))}" r="${f(eye.r * k)}" fill="#fbf7ea" stroke-width="1.1"/><circle cx="${f(X(eye.x) + eye.r * k * 0.18)}" cy="${f(Y(eye.y))}" r="${f(eye.r * k * 0.5)}" fill="${INK}" stroke="none"/>`) +
    `</g>` +
    (sil
      ? `<text x="${f(X(0.3))}" y="${f(Y(eye.y) + 1)}" text-anchor="middle" dominant-baseline="middle" font-family="Caveat,cursive" font-size="${f(Math.max(12, Math.min(26, eye.r * k * 3)))}" font-weight="700" fill="#efe4c9">?</text>`
      : '') +
    ruler +
    `</svg>`
  );
}
