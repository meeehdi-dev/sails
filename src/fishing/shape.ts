// PURE fish geometry (no three, no DOM): shape parameters in, closed outline + fin polylines out.
// One source for the 3D mesh (fishing/mesh.ts) and the 2D ink drawing (ui/fish-art.ts).
// Coordinates: the body is 1 long, nose at +x, tail root at x = -0.5, y up. Rings are closed (the last point is NOT repeated).
import type { FishShape } from './species.ts';

export type Pt = readonly [number, number];
export type Ray = readonly [Pt, Pt];
export interface Fin {
  /** Closed ring (fin base is hidden inside the body). */
  ring: Pt[];
  /** Fin-ray lines, base to edge. */
  rays: Ray[];
}
export interface FishOutline {
  /** Closed body ring: top from tail to nose, then the belly back to the tail. */
  body: Pt[];
  tail: Fin;
  /** Zero, one or two (double) dorsal fins. */
  dorsal: Fin[];
  /** Belly fin(s). */
  anal: Fin;
  pectoral: Fin;
  eye: { x: number; y: number; r: number };
  /** Open polylines. */
  gill: Pt[];
  mouth: Pt[];
  lateral: Pt[];
}

/** Every point of every ring lies in this box (body length 1). */
export const OUTLINE_BOUNDS = { minX: -1.05, maxX: 0.5001, maxY: 0.75 };

interface Kind {
  p: number;
  q: number;
  /** Tail-root height as a fraction of the peak. */
  ped: number;
  /** Belly depth relative to the back. */
  belly: number;
  /** Half thickness (z) relative to the half height, for the 3D loft. */
  kz: number;
}
const KINDS: Record<FishShape['body'], Kind> = {
  torpedo: { p: 0.9, q: 0.5, ped: 0.22, belly: 0.85, kz: 0.75 },
  deep: { p: 0.8, q: 0.6, ped: 0.16, belly: 0.82, kz: 0.45 },
  flat: { p: 1, q: 0.8, ped: 0.12, belly: 1, kz: 0.28 },
  eel: { p: 0.25, q: 0.45, ped: 0.8, belly: 1, kz: 1 },
  round: { p: 0.55, q: 0.5, ped: 0.3, belly: 0.95, kz: 0.95 },
  long: { p: 0.8, q: 0.5, ped: 0.24, belly: 0.9, kz: 0.7 },
};

const peakOf = (k: Kind): number => {
  const u = k.p / (k.p + k.q);
  return Math.pow(u, k.p) * Math.pow(1 - u, k.q);
};

/** Half height of the body above (top) and below (bot) the midline at `u` (0 tail .. 1 nose). */
export function profile(s: FishShape, u: number): { top: number; bot: number } {
  const k = KINDS[s.body],
    H = 0.5 / s.aspect,
    x = Math.min(1, Math.max(0, u)),
    n = (Math.pow(x, k.p) * Math.pow(1 - x, k.q)) / peakOf(k),
    e = H * (n + k.ped * (1 - x) * (1 - x));
  return { top: e, bot: e * k.belly };
}

/** Half thickness of the body (3D only). */
export const halfThickness = (s: FishShape, u: number): number => {
  const p = profile(s, u);
  return KINDS[s.body].kz * Math.max(p.top, p.bot);
};

const hash = (i: number, j: number): number => {
  let h = Math.imul(i + 374761393, 668265263) ^ Math.imul(j + 1274126177, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Pattern strength 0..1 at body position u (0 tail .. 1 nose), v (-1 belly .. 1 back). Used by the 3D paint; the drawing uses vector marks of the same density. */
export function patternWeight(kind: FishShape['pattern'], u: number, v: number): number {
  switch (kind) {
    case 'plain':
      return 0;
    case 'stripes':
      return u > 0.18 && u < 0.88 && v > -0.55 && (u * 8) % 1 < 0.45 ? 1 : 0;
    case 'bands':
      return u > 0.2 && u < 0.85 && (u * 3.4) % 1 < 0.5 ? 1 : 0;
    case 'spots': {
      const i = Math.floor(u * 9),
        j = Math.floor((v + 1) * 2.5);
      return u > 0.12 && u < 0.85 && hash(i, j) < 0.5 ? 1 : 0;
    }
    case 'speckle': {
      const i = Math.floor(u * 22),
        j = Math.floor((v + 1) * 5);
      return hash(i, j) < 0.2 ? 1 : 0;
    }
    case 'scales':
      return (Math.floor(u * 11) + Math.floor((v + 1) * 3)) % 2 === 0 && u > 0.15 && u < 0.85 ? 0.45 : 0;
  }
}

/** Quadratic bezier a -> b through control c, `n` segments, including both ends. */
function quad(a: Pt, c: Pt, b: Pt, n: number, out: Pt[]): void {
  for (let i = 0; i <= n; i++) {
    const t = i / n,
      m = 1 - t;
    out.push([m * m * a[0] + 2 * m * t * c[0] + t * t * b[0], m * m * a[1] + 2 * m * t * c[1] + t * t * b[1]]);
  }
}

const N_BODY = 22;
const xOf = (u: number): number => u - 0.5;

function bodyRing(s: FishShape): Pt[] {
  const ring: Pt[] = [];
  // cosine-ish spacing: dense at the nose
  const us: number[] = [];
  for (let i = 0; i <= N_BODY; i++) us.push(Math.sin((i / N_BODY) * Math.PI * 0.5));
  for (const u of us) ring.push([xOf(u), profile(s, u).top]);
  for (let i = N_BODY - 1; i >= 0; i--) ring.push([xOf(us[i]!), -profile(s, us[i]!).bot]);
  // the nose point appears once (top and belly meet at u = 1)
  return ring;
}

type Edge = (sFrac: number) => number;
/** A fin along the back (sign +1) or belly (-1) between body positions u0..u1, `amp` tall. */
function ridgeFin(sh: FishShape, sign: 1 | -1, u0: number, u1: number, amp: number, a: number, b: number): Fin {
  const N = 10,
    peak = Math.pow(a / (a + b), a) * Math.pow(b / (a + b), b),
    g: Edge = (t) => (Math.pow(t, a) * Math.pow(1 - t, b)) / peak;
  const edge: Pt[] = [],
    base: Pt[] = [],
    rays: Ray[] = [];
  const surf = (u: number): number => {
    const p = profile(sh, u);
    return sign > 0 ? p.top : p.bot;
  };
  for (let i = 0; i <= N; i++) {
    const t = i / N,
      u = u0 + (u1 - u0) * t;
    edge.push([xOf(u), sign * (surf(u) + g(t) * amp)]);
  }
  for (let i = N; i >= 0; i--) {
    const u = u0 + (u1 - u0) * (i / N);
    base.push([xOf(u), sign * surf(u) * 0.86]);
  }
  for (let i = 1; i < N; i++) {
    const u = u0 + (u1 - u0) * (i / N),
      ub = Math.min(u1, u + 0.035);
    rays.push([[xOf(ub), sign * surf(ub) * 0.9], edge[i]!]);
  }
  return { ring: [...edge, ...base], rays };
}

function tailFin(sh: FishShape, H: number): Fin {
  const k = KINDS[sh.body],
    pT = H * k.ped,
    pB = pT * k.belly,
    S = Math.min(0.24, Math.max(0.05, H * 1.0 + 0.03)),
    lt = 0.22,
    X0 = -0.5 + 0.02,
    ring: Pt[] = [],
    rays: Ray[] = [];
  const top0: Pt = [X0, pT],
    bot0: Pt = [X0, -pB];
  const mid: Pt = [-0.5, 0];
  switch (sh.tail) {
    case 'fork': {
      const tip: Pt = [-0.5 - lt, S],
        tipB: Pt = [-0.5 - lt, -S];
      quad(top0, [-0.5 - lt * 0.5, (pT + S) / 2 + S * 0.12], tip, 5, ring);
      quad(tip, [-0.5 - lt * 0.8, S * 0.3], [-0.5 - lt * 0.58, 0], 3, ring);
      quad([-0.5 - lt * 0.58, 0], [-0.5 - lt * 0.8, -S * 0.3], tipB, 3, ring);
      quad(tipB, [-0.5 - lt * 0.5, -(pB + S) / 2 - S * 0.12], bot0, 5, ring);
      break;
    }
    case 'lunate': {
      const L = lt * 1.15,
        SS = S * 1.2,
        tip: Pt = [-0.5 - L, SS],
        tipB: Pt = [-0.5 - L, -SS];
      quad(top0, [-0.5 - L * 0.2, SS * 0.75], tip, 6, ring);
      quad(tip, [-0.5 - L * 0.55, SS * 0.25], [-0.5 - L * 0.4, 0], 4, ring);
      quad([-0.5 - L * 0.4, 0], [-0.5 - L * 0.55, -SS * 0.25], tipB, 4, ring);
      quad(tipB, [-0.5 - L * 0.2, -SS * 0.75], bot0, 6, ring);
      break;
    }
    case 'round':
    case 'fan': {
      const fan = sh.tail === 'fan',
        L = lt * (fan ? 1.15 : 0.95),
        SS = Math.min(0.27, S * (fan ? 1.25 : 1.0)),
        a0 = 1.05,
        n = 16;
      ring.push(top0);
      for (let i = 0; i <= n; i++) {
        const a = a0 + (i / n) * (Math.PI * 2 - 2 * a0),
          scallop = fan ? 1 + 0.07 * Math.cos(a * 6) : 1;
        ring.push([-0.5 + Math.cos(a) * L * scallop, Math.sin(a) * SS * scallop]);
      }
      ring.push(bot0);
      break;
    }
    case 'whip': {
      const tip: Pt = [-0.5 - lt * 1.5, 0];
      quad(top0, [-0.5 - lt * 0.6, pT * 0.75], tip, 6, ring);
      quad(tip, [-0.5 - lt * 0.6, -pB * 0.75], bot0, 6, ring);
      break;
    }
  }
  // rays fan out from the tail root to the edge points
  const root: Pt = [X0 + 0.01, mid[1]];
  for (let i = 1; i < ring.length - 1; i += 2) rays.push([root, ring[i]!]);
  return { ring, rays };
}

function pectoralFin(sh: FishShape, H: number): Fin {
  const len = 0.07 + 0.17 * sh.pectoral,
    w = len * 0.45,
    x0 = xOf(0.68),
    y0 = -0.14 * H,
    ring: Pt[] = [],
    rays: Ray[] = [];
  const a: Pt = [x0 + 0.02, y0 + w * 0.35],
    tip: Pt = [x0 - len, y0 - len * 0.3],
    b: Pt = [x0 - 0.005, y0 - w * 0.45];
  quad(a, [x0 - len * 0.35, y0 + w * 1.0], tip, 6, ring);
  quad(tip, [x0 - len * 0.5, y0 - w * 0.55], b, 5, ring);
  const root: Pt = [x0 + 0.005, y0 - w * 0.05];
  for (let i = 1; i < ring.length - 1; i += 2) rays.push([root, ring[i]!]);
  return { ring, rays };
}

/** Pure and deterministic: the same shape gives the same polylines. */
export function fishOutline(sh: FishShape): FishOutline {
  const H = 0.5 / sh.aspect;
  const dorsal: Fin[] = [];
  switch (sh.dorsal) {
    case 'none':
      break;
    case 'single':
      dorsal.push(ridgeFin(sh, 1, 0.36, 0.72, H * 0.6 + 0.025, 1.5, 0.8));
      break;
    case 'double':
      dorsal.push(
        ridgeFin(sh, 1, 0.3, 0.5, H * 0.5 + 0.02, 1.2, 0.8),
        ridgeFin(sh, 1, 0.56, 0.78, H * 0.38 + 0.015, 1.1, 0.9),
      );
      break;
    case 'long':
      dorsal.push(ridgeFin(sh, 1, 0.22, 0.92, H * 0.32 + 0.015, 0.7, 0.7));
      break;
    case 'sail':
      dorsal.push(ridgeFin(sh, 1, 0.28, 0.88, H * 1.1 + 0.04, 1.1, 0.9));
      break;
  }
  const ribbon = sh.body === 'eel' || sh.body === 'flat';
  const anal = ribbon
    ? ridgeFin(sh, -1, 0.25, 0.85, H * 0.3 + 0.012, 0.8, 0.8)
    : ridgeFin(sh, -1, 0.3, 0.5, H * 0.4 + 0.02, 1.3, 0.8);
  const t87 = profile(sh, 0.87).top,
    er = Math.min(0.06, t87 * 0.6, Math.max(0.014, H * 0.26 + 0.008));
  const gill: Pt[] = [],
    lateral: Pt[] = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6,
      p = profile(sh, 0.74);
    gill.push([xOf(0.74) - 0.025 * Math.sin(Math.PI * t), p.top * 0.82 - t * (p.top * 0.82 + p.bot * 0.7)]);
  }
  for (let i = 0; i <= 12; i++) {
    const u = 0.72 - i * 0.05;
    if (u > 0.06) lateral.push([xOf(u), profile(sh, u).top * 0.12]);
  }
  return {
    body: bodyRing(sh),
    tail: tailFin(sh, H),
    dorsal,
    anal,
    pectoral: pectoralFin(sh, H),
    eye: { x: xOf(0.87), y: t87 * 0.3, r: er },
    gill,
    mouth: [
      [0.498, -0.01 * H],
      [0.455, -0.1 * H],
    ],
    lateral,
  };
}

/** All closed rings of an outline, for bounds checks and fitting. */
export function rings(o: FishOutline): Pt[][] {
  const r = [o.body, o.tail.ring, o.anal.ring, o.pectoral.ring];
  for (const d of o.dorsal) r.push(d.ring);
  return r;
}

export function outlineBounds(o: FishOutline): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const ring of rings(o))
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  return { minX, maxX, minY, maxY };
}
