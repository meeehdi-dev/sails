// Procedural low-poly town meshes for a city island (three). One merged body geometry (walls, roofs, landmark, dark
// windows) with vertex colours + one merged window geometry whose material is shared per theme (emissive = night x glow).
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, type ShaderMaterial } from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { flat, outlineMat, toonMat } from '../render/toon.ts';
import { hash3 } from './rng.ts';
import type { Building, City, Landmark } from './city.ts';
import { THEMES, type RoofKind, type Theme, type ThemeId } from './themes.ts';

type V3 = readonly [number, number, number];
type Prof = readonly (readonly [number, number])[];
/** Landmarks are authored at house scale and drawn this much bigger. */
const LM_SCALE = 1.5,
  SQ2 = Math.SQRT2,
  PANE = 0x2b3548,
  DOOR = 0x4a3426,
  STONE = 0x6b5f58;

/** Triangle soup in island-local coordinates; parts are authored in a local frame (origin + yaw set by `at`). */
class Mesher {
  pos: number[] = [];
  col: number[] = [];
  private bx = 0;
  private by = 0;
  private bz = 0;
  private cs = 1;
  private k = 1;
  private sn = 0;
  private rgb: V3 = [1, 1, 1];
  /** Convex parts: triangles are flipped to face away from this local point; null = trust the winding. */
  private ctr: V3 | null = null;

  at(x: number, y: number, z: number, yaw: number, scale = 1): void {
    this.k = scale;
    this.bx = x;
    this.by = y;
    this.bz = z;
    this.cs = Math.cos(yaw);
    this.sn = Math.sin(yaw);
  }
  color(hex: number): void {
    this.rgb = [(hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
  }
  tri(a: V3, b: V3, c: V3): void {
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      uz = b[2] - a[2],
      vx = c[0] - a[0],
      vy = c[1] - a[1],
      vz = c[2] - a[2];
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-9) return;
    const k = this.ctr;
    if (
      k &&
      nx * ((a[0] + b[0] + c[0]) / 3 - k[0]) +
        ny * ((a[1] + b[1] + c[1]) / 3 - k[1]) +
        nz * ((a[2] + b[2] + c[2]) / 3 - k[2]) <
        0
    )
      [b, c] = [c, b];
    for (const p of [a, b, c]) {
      const k = this.k;
      this.pos.push(
        this.bx + (p[0] * this.cs + p[2] * this.sn) * k,
        this.by + p[1] * k,
        this.bz + (p[2] * this.cs - p[0] * this.sn) * k,
      );
      this.col.push(this.rgb[0], this.rgb[1], this.rgb[2]);
    }
  }
  quad(a: V3, b: V3, c: V3, d: V3): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }
  /** Centre-based box; `rz` tilts it in the xy plane about its centre. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, rz = 0, bottom = false): void {
    const co = Math.cos(rz),
      si = Math.sin(rz),
      p: V3[] = [];
    for (let i = 0; i < 8; i++) {
      const x = (i & 4 ? 0.5 : -0.5) * sx,
        y = (i & 2 ? 0.5 : -0.5) * sy,
        z = (i & 1 ? 0.5 : -0.5) * sz;
      p.push([cx + x * co - y * si, cy + x * si + y * co, cz + z]);
    }
    this.ctr = [cx, cy, cz];
    const f = (a: number, b: number, c: number, d: number): void => this.quad(p[a]!, p[b]!, p[c]!, p[d]!);
    f(4, 5, 7, 6);
    f(0, 1, 3, 2);
    f(2, 3, 7, 6);
    f(1, 5, 7, 3);
    f(0, 4, 6, 2);
    if (bottom) f(0, 1, 5, 4);
    this.ctr = null;
  }
  /** Surface of revolution: `prof` is [radius, height] from the bottom, travelling so that the outside is on the right. */
  lathe(
    cx: number,
    y0: number,
    cz: number,
    sides: number,
    sx: number,
    sz: number,
    ys: number,
    prof: Prof,
    rot = 0,
  ): void {
    this.ctr = null;
    const ring = (i: number, k: number): V3 => {
      const a = rot + (k / sides) * Math.PI * 2,
        [r, y] = prof[i]!;
      return [cx + Math.cos(a) * r * sx, y0 + y * ys, cz + Math.sin(a) * r * sz];
    };
    for (let i = 0; i + 1 < prof.length; i++)
      for (let k = 0; k < sides; k++) {
        const A = ring(i, k),
          B = ring(i, k + 1),
          C = ring(i + 1, k + 1),
          D = ring(i + 1, k);
        this.tri(A, D, C);
        this.tri(A, C, B);
      }
  }
  /** Square-based hip roof / pyramid (r = 1 at the footprint corners). */
  hip(cx: number, cz: number, w: number, d: number, y0: number, rh: number, ov = 0.3): void {
    this.lathe(
      cx,
      y0,
      cz,
      4,
      (w / 2 + ov) * SQ2,
      (d / 2 + ov) * SQ2,
      rh,
      [
        [1, 0],
        [0, 1],
      ],
      Math.PI / 4,
    );
  }
  /** Gable prism, ridge along x (or z). */
  gable(
    cx: number,
    cz: number,
    alongX: boolean,
    w: number,
    d: number,
    y0: number,
    rh: number,
    ov = 0.35,
    ovE = 0.15,
  ): void {
    const L = (alongX ? w : d) / 2 + ovE,
      S = (alongX ? d : w) / 2 + ov;
    const P = (u: number, v: number, y: number): V3 => (alongX ? [cx + u, y, cz + v] : [cx + v, y, cz + u]);
    this.ctr = [cx, y0 + rh * 0.3, cz];
    this.quad(P(-L, -S, y0), P(L, -S, y0), P(L, 0, y0 + rh), P(-L, 0, y0 + rh));
    this.quad(P(-L, S, y0), P(-L, 0, y0 + rh), P(L, 0, y0 + rh), P(L, S, y0));
    this.tri(P(-L, -S, y0), P(-L, S, y0), P(-L, 0, y0 + rh));
    this.tri(P(L, -S, y0), P(L, S, y0), P(L, 0, y0 + rh));
    this.ctr = null;
  }
  /** Flat quad on a wall plane facing `face` (0 +z, 1 +x, 2 -z, 3 -x), centred at (x, y, z) on the plane. */
  window(face: number, x: number, y: number, z: number, ww: number, wh: number): void {
    const nx = [0, 1, 0, -1][face]!,
      nz = [1, 0, -1, 0][face]!,
      tx = nz * ww * 0.5,
      tz = -nx * ww * 0.5,
      h = wh * 0.5;
    x += nx * 0.04;
    z += nz * 0.04;
    this.ctr = null;
    this.quad([x - tx, y - h, z - tz], [x + tx, y - h, z + tz], [x + tx, y + h, z + tz], [x - tx, y + h, z - tz]);
  }
}

const cyl = (m: Mesher, cx: number, y0: number, cz: number, h: number, r0: number, r1: number, sides = 8): void =>
  m.lathe(
    cx,
    y0,
    cz,
    sides,
    1,
    1,
    1,
    [
      [r0, 0],
      [r1, h],
      [0, h],
    ],
    Math.PI / 2 - Math.PI / sides,
  );
const DOME: Prof = [0, 1, 2, 3, 4].map((i) => [Math.cos((i / 4) * 1.5708), Math.sin((i / 4) * 1.5708)] as const);
const ONION: Prof = [
  [0.7, 0],
  [1, 0.3],
  [0.92, 0.6],
  [0.45, 0.9],
  [0.3, 1.1],
  [0, 1.9],
];
/** East Asian roof: the eave tip flares up and out past a lower lip, then a concave sweep to the ridge. */
const PAGODA: Prof = [
  [1.75, 0.34],
  [1.3, 0.04],
  [0.95, 0.1],
  [0.6, 0.38],
  [0.28, 0.72],
  [0, 1],
];
const CAP: Prof = [
  [0.45, 0],
  [1, -0.05],
  [1.02, 0.12],
  [0.82, 0.42],
  [0.5, 0.62],
  [0, 0.72],
];
const SPIKE: Prof = [
  [1, 0],
  [0, 1],
];

interface Ctx {
  b: Mesher;
  w: Mesher;
  theme: Theme;
}
const pal = (a: readonly number[], i: number): number => a[i % a.length]!;
/** Window is lit with probability 3/4 (decided at build). */
const lit = (seed: number, i: number): boolean => hash3(seed | 0, i, 0x71) % 4 !== 0;
const win = (
  c: Ctx,
  seed: number,
  i: number,
  face: number,
  x: number,
  y: number,
  z: number,
  ww = 0.9,
  wh = 1.2,
): void => {
  if (lit(seed, i)) c.w.window(face, x, y, z, ww, wh);
  else {
    c.b.color(PANE);
    c.b.window(face, x, y, z, ww, wh);
  }
};

function roof(c: Ctx, kind: RoofKind, w: number, d: number, y0: number, rc: number, ac: number, seed: number): void {
  const m = c.b,
    mn = Math.min(w, d),
    rad = mn / 2;
  m.color(rc);
  switch (kind) {
    case 'gable': {
      const alongX = w >= d,
        rh = mn * 0.48 + 0.3;
      m.gable(0, 0, alongX, w, d, y0, rh);
      if ((seed & 3) === 0) {
        m.color(STONE);
        m.box(alongX ? w * 0.25 : 0, y0 + rh * 0.6, alongX ? 0 : d * 0.25, 0.6, rh * 0.8 + 0.8, 0.6);
      }
      break;
    }
    case 'hip':
      m.hip(0, 0, w, d, y0, mn * 0.4 + 0.4);
      break;
    case 'pagoda': {
      m.lathe(0, y0 - 0.1, 0, 4, (w / 2) * SQ2, (d / 2) * SQ2, mn * 0.6, PAGODA, Math.PI / 4);
      m.color(ac);
      m.box(0, y0 + mn * 0.55 + 0.9, 0, 0.12, 1.4, 0.12);
      break;
    }
    case 'dome':
      m.lathe(0, y0, 0, 8, rad, rad, rad * 0.9, DOME);
      m.color(ac);
      m.lathe(0, y0 + rad * 0.9, 0, 4, 0.12, 0.12, 0.9, SPIKE);
      break;
    case 'onion':
      m.lathe(0, y0, 0, 8, rad * 0.9, rad * 0.9, rad * 0.95, ONION);
      break;
    case 'cone': {
      const r = Math.hypot(w, d) * 0.43;
      m.lathe(0, y0, 0, 8, r, r, r * 0.95, [
        [1.05, 0],
        [0, 1],
      ]);
      break;
    }
    case 'flat': {
      m.color(ac);
      for (const s of [-1, 1]) {
        m.box(0, y0 + 0.25, s * (d / 2 - 0.1), w, 0.5, 0.2);
        m.box(s * (w / 2 - 0.1), y0 + 0.25, 0, 0.2, 0.5, d - 0.4);
      }
      m.color(rc);
      m.box(0, y0 + 0.08, 0, w - 0.2, 0.16, d - 0.2);
      if ((seed & 3) === 1) m.box(w * 0.2, y0 + 0.9, d * 0.1, 1.2, 0.9, 1.2);
      break;
    }
    case 'spire': {
      m.box(0, y0 + 0.1, 0, w, 0.2, d);
      m.color(ac);
      m.lathe(0, y0, 0, 4, 0.4, 0.4, 3 + (seed & 7) * 0.4, SPIKE, Math.PI / 4);
      break;
    }
    case 'mushroom': {
      const r = Math.max(w, d) * 0.62;
      m.lathe(0, y0, 0, 10, r, r, r, CAP);
      m.color(pal(c.theme.palette.accent, 0));
      for (let i = 0; i < 3; i++) {
        const a = ((seed >>> (i * 5)) & 31) * 0.2 + i * 2.1,
          rr = 0.62;
        m.lathe(Math.cos(a) * rr * r, y0 + r * 0.5 + 0.05, Math.sin(a) * rr * r, 5, 0.2 * r, 0.2 * r, 0.7, [
          [1, 0],
          [0.55, 0.4],
          [0, 0.45],
        ]);
      }
      break;
    }
  }
}

function building(c: Ctx, b: Building, ox: number, oz: number, ribbon: boolean): void {
  const th = c.theme,
    { w, d, h, storeys } = b,
    wall = pal(th.palette.wall, b.wall),
    rc = pal(th.palette.roof, b.roofColor),
    ac = pal(th.palette.accent, b.accent);
  const lift = th.kit.stilts ? (ribbon ? 2.6 : 1.5) : 0;
  for (const m of [c.b, c.w]) m.at(b.x - ox, b.y, b.z - oz, b.yaw);
  if (lift) {
    c.b.color(DOOR);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) c.b.box(sx * (w / 2 - 0.4), (lift - 1) / 2, sz * (d / 2 - 0.4), 0.3, lift + 1, 0.3);
    c.b.box(0, lift - 0.12, 0, w + 0.5, 0.24, d + 0.5);
  }
  const y0 = lift - (lift ? 0 : 0.8);
  c.b.color(wall);
  c.b.box(0, (y0 + lift + h) / 2, 0, w, lift + h - y0, d);
  // door and windows
  c.b.color(DOOR);
  c.b.window(0, w * 0.25, lift + 1, d / 2, 1, 2);
  for (let i = 0; i < b.windows; i++) {
    const s = i % storeys,
      face = Math.floor(i / storeys) % 4,
      half = face % 2 === 0 ? d / 2 : w / 2,
      fw = face % 2 === 0 ? w : d,
      y = lift + s * 3.2 + 1.9;
    const u = face === 0 && s === 0 ? -fw * 0.22 : 0;
    const nx = [0, 1, 0, -1][face]!,
      nz = [1, 0, -1, 0][face]!;
    const x = nx * half + nz * u,
      z = nz * half - nx * u;
    if (ribbon) win(c, b.litSeed, i, face, x, y, z, fw * 0.7, 0.8);
    else win(c, b.litSeed, i, face, x, y, z);
  }
  if (ribbon) {
    for (let s = 1; s <= storeys; s++) c.w.box(0, lift + s * 3.2 - 0.1, 0, w + 0.12, 0.2, d + 0.12);
  } else if (storeys > 1) {
    c.b.color(ac);
    for (let s = 1; s < storeys; s++) c.b.box(0, lift + s * 3.2, 0, w + 0.12, 0.2, d + 0.12);
  }
  roof(c, b.roof, w, d, lift + h, rc, ac, b.litSeed);
}

// --- landmarks (local frame: origin at the plinth top, +z faces the sea side before yaw) ---
function landmark(c: Ctx, l: Landmark, ox: number, oy: number, oz: number): void {
  const th = c.theme,
    m = c.b,
    P = th.palette,
    W = pal(P.wall, 0),
    W2 = pal(P.wall, 1),
    R = pal(P.roof, 0),
    R2 = pal(P.roof, 1),
    A = pal(P.accent, 0),
    A2 = pal(P.accent, 1);
  for (const q of [c.b, c.w]) q.at(ox, oy, oz, l.yaw, LM_SCALE);
  const sd = 0x51;
  const rows = (face: number, x: number, z: number, ys: number[], ww = 0.8, wh = 1.3): void =>
    ys.forEach((y, i) => win(c, sd + face, i + face * 7, face, x, y, z, ww, wh));
  switch (l.kind) {
    case 'pagoda-tower': {
      let y = 0;
      for (let i = 0; i < 5; i++) {
        const s = 4.6 - i * 0.7,
          th2 = 2;
        m.color(W2);
        m.box(0, y + th2 / 2, 0, s, th2, s);
        m.color(A);
        for (const sx of [-1, 1])
          for (const sz of [-1, 1]) m.box(sx * s * 0.5, y + th2 / 2, sz * s * 0.5, 0.28, th2, 0.28);
        rows(0, 0, s / 2, [y + 1.1], 0.9, 1);
        rows(1, s / 2, 0, [y + 1.1], 0.9, 1);
        m.color(R);
        m.lathe(0, y + th2, 0, 4, (s / 2) * SQ2, (s / 2) * SQ2, 1.3, PAGODA, Math.PI / 4);
        y += th2 + 0.9;
      }
      m.color(A2);
      m.lathe(0, y, 0, 6, 0.25, 0.25, 3, SPIKE);
      m.box(0, y + 1.1, 0, 0.9, 0.12, 0.9);
      break;
    }
    case 'cathedral': {
      m.color(W);
      m.box(0, 2.6, 0, 5.2, 5.2, 9);
      m.color(R);
      m.gable(0, 0, false, 5.2, 9, 5.2, 2.4);
      m.color(W2);
      cyl(m, 0, 5.2, -0.5, 1.4, 2.3, 2.3, 10);
      m.color(A);
      m.lathe(0, 6.6, -0.5, 10, 2.3, 2.3, 2.3, DOME);
      m.lathe(0, 8.9, -0.5, 4, 0.12, 0.12, 1.1, SPIKE);
      m.color(W);
      m.box(3.6, 6, 3.2, 2.8, 12, 2.8);
      m.color(PANE);
      for (const f of [0, 1, 2, 3])
        m.window(f, 3.6 + [0, 1.4, 0, -1.4][f]!, 10.3, 3.2 + [1.4, 0, -1.4, 0][f]!, 1.2, 1.8);
      m.color(R);
      m.hip(3.6, 3.2, 2.8, 2.8, 12, 4.2);
      m.color(A2);
      m.box(3.6, 16.9, 3.2, 0.14, 1.4, 0.14);
      for (let i = 0; i < 3; i++) win(c, sd, i, 1, 2.6, 2.6, 1 + i * 1.7 - 2.6 + 0.5, 0.8, 2.2);
      for (let i = 0; i < 3; i++) win(c, sd + 3, i, 3, -2.6, 2.6, -2.5 + i * 2.2, 0.8, 2.2);
      rows(0, 0, 4.5, [2.6], 1.2, 2.6);
      break;
    }
    case 'round-tower':
      m.color(W);
      cyl(m, 0, 0, 0, 13, 2.4, 1.6);
      m.color(A);
      cyl(m, 0, 6, 0, 0.3, 2.0, 2.0);
      m.color(R);
      m.lathe(
        0,
        13,
        0,
        8,
        1,
        1,
        4,
        [
          [2.0, 0],
          [0, 1],
        ],
        Math.PI / 2 - Math.PI / 8,
      );
      m.color(DOOR);
      m.window(0, 0, 1.2, 2.2, 1.1, 2.1);
      rows(0, 0, 2.0, [5, 8.5, 11.2], 0.5, 1.1);
      rows(1, 1.9, 0, [8.5], 0.5, 1.1);
      m.color(W2);
      m.box(3.5, 1.5, -1.5, 4, 3, 3.2);
      m.color(R2);
      m.gable(3.5, -1.5, true, 4, 3.2, 3, 1.8);
      rows(0, 3.5, 0.1, [1.6], 0.8, 1);
      break;
    case 'stave-hall': {
      m.color(pal(P.wall, 3));
      m.box(0, 1.6, 0, 8, 3.2, 5.4);
      m.color(R);
      m.gable(0, 0, true, 8, 5.4, 3.2, 2.2, 0.5, 0.3);
      m.color(pal(P.wall, 3));
      m.box(0, 4.9, 0, 4.6, 2.4, 3.4);
      m.color(R);
      m.gable(0, 0, true, 4.6, 3.4, 5.9, 1.8, 0.45, 0.3);
      m.color(pal(P.wall, 3));
      m.box(0, 8, 0, 1.8, 2.6, 1.8);
      m.color(R);
      m.lathe(0, 9.3, 0, 4, 1.3, 1.3, 4, SPIKE, Math.PI / 4);
      m.color(A);
      for (const sx of [-1, 1])
        for (const rz of [0.5, -0.5]) m.box(sx * (4.5 + rz * 0.1), 3.2 + 1.2 + 0.4, 0, 0.12, 1.2, 0.12, rz * sx);
      rows(0, -2, 2.7, [1.8], 0.8, 1.1);
      rows(0, 2, 2.7, [1.8], 0.8, 1.1);
      m.color(DOOR);
      m.window(0, 0, 1.1, 2.7, 1.2, 2.2);
      break;
    }
    case 'minaret': {
      m.color(W);
      m.box(1.5, 1.8, 1, 7, 3.6, 5.6);
      m.color(A);
      m.lathe(1.5, 3.6, 1, 10, 2.4, 2.4, 2.4, DOME);
      for (const sx of [-1, 1])
        for (const sz of [-1, 1]) {
          m.color(W2);
          m.box(1.5 + sx * 3.2, 4.3, 1 + sz * 2.5, 0.8, 1.4, 0.8);
          m.color(A);
          m.lathe(1.5 + sx * 3.2, 5, 1 + sz * 2.5, 6, 0.7, 0.7, 0.8, DOME);
        }
      m.color(W2);
      cyl(m, -3.2, 0, -2.4, 11, 1, 0.75);
      m.color(A2);
      for (const y of [7.4, 10.4])
        m.lathe(-3.2, y, -2.4, 8, 1, 1, 1, [
          [0.8, 0],
          [1.4, 0],
          [1.4, 0.3],
          [0.8, 0.3],
        ]);
      m.color(A);
      m.lathe(-3.2, 11, -2.4, 8, 1, 1, 1.8, ONION);
      m.lathe(-3.2, 12.7, -2.4, 4, 0.1, 0.1, 1.2, SPIKE);
      rows(0, 1.5, 3.8, [1.7], 0.9, 1.3);
      rows(1, 5, 1, [1.7], 0.9, 1.3);
      m.color(DOOR);
      m.window(0, 1.5, 1.2, 3.8, 1.6, 2.2);
      break;
    }
    case 'sky-spire': {
      m.color(pal(P.wall, 1));
      m.box(0, 5.5, 0, 3.6, 11, 3.6);
      for (let f = 0; f < 4; f++)
        for (let i = 0; i < 4; i++) {
          const nx = [0, 1, 0, -1][f]!,
            nz = [1, 0, -1, 0][f]!;
          c.w.window(f, nx * 1.8, 1.5 + i * 2.5, nz * 1.8, 2.6, 0.8);
        }
      m.color(A);
      m.lathe(0, 11, 0, 12, 1, 1, 1, [
        [1.0, 0],
        [3.4, 0.5],
        [3.4, 1.2],
        [1.4, 1.7],
        [0, 1.7],
      ]);
      c.w.lathe(0, 11, 0, 12, 1, 1, 1, [
        [3.43, 0.62],
        [3.43, 1.0],
      ]);
      m.color(pal(P.wall, 2));
      m.lathe(0, 12.7, 0, 4, 0.4, 0.4, 7, SPIKE, Math.PI / 4);
      c.w.box(0, 19.8, 0, 0.5, 0.5, 0.5);
      for (const y of [0.4, 11]) c.w.box(0, y, 0, 3.72, 0.2, 3.72);
      break;
    }
    case 'windmill': {
      m.color(W);
      cyl(m, 0, 0, 0, 7, 2.7, 1.9);
      m.color(A);
      m.lathe(
        0,
        7,
        0,
        8,
        1,
        1,
        2.4,
        [
          [2.3, 0],
          [0, 1],
        ],
        Math.PI / 2 - Math.PI / 8,
      );
      m.color(DOOR);
      m.window(0, 0, 1.1, 2.55, 1, 2);
      rows(0, 0, 2.15, [4], 0.6, 0.9);
      rows(1, 2.15, 0, [4], 0.6, 0.9);
      const hz = 2.4,
        hy = 7.3;
      for (let k = 0; k < 4; k++) {
        const t = Math.PI / 4 + (k * Math.PI) / 2,
          dx = -Math.sin(t),
          dy = Math.cos(t);
        m.color(DOOR);
        m.box(dx * 3.1, hy + dy * 3.1, hz, 0.18, 6.2, 0.14, t);
        m.color(W2);
        m.box(dx * 3.6 + dy * 0.55, hy + dy * 3.6 - dx * 0.55, hz + 0.06, 0.9, 4.2, 0.08, t);
      }
      m.color(DOOR);
      m.box(0, hy, hz - 0.2, 0.6, 0.6, 0.8);
      m.color(W2);
      m.box(4, 1.4, 1.5, 3, 2.8, 2.6);
      m.color(R2);
      m.hip(4, 1.5, 3, 2.6, 2.8, 1.2);
      break;
    }
    case 'totem-house': {
      m.color(pal(P.wall, 1));
      m.box(0, 0.9, 0, 4.6, 1.8, 8);
      m.color(R);
      m.gable(0, 0, false, 4.6, 8, 1.8, 4.8, 0.7, 0.5);
      m.color(DOOR);
      m.window(0, 0, 1.2, 4.5, 1.5, 2.4);
      rows(0, 0, 4.5, [3.8], 0.8, 0.8);
      m.color(A);
      m.box(0, 6.8, 4.1, 0.25, 1, 0.25, 0.7);
      for (const sx of [-1, 1]) {
        for (let i = 0; i < 6; i++) {
          m.color(i % 3 === 0 ? A : i % 3 === 1 ? A2 : R);
          m.box(sx * 3.6, 0.45 + i * 0.85, 4.2, 0.8, 0.85, 0.8);
        }
        m.color(DOOR);
        m.lathe(sx * 3.6, 5.5, 4.2, 4, 0.55, 0.55, 1.2, SPIKE, Math.PI / 4);
      }
      break;
    }
    case 'clock-tower': {
      m.color(W);
      m.box(0, 5, 0, 3.6, 10, 3.6);
      m.color(A);
      m.box(0, 6.4, 0, 3.9, 0.35, 3.9);
      m.box(0, 10.1, 0, 4.2, 0.4, 4.2);
      m.color(W);
      m.box(0, 11.9, 0, 3.8, 3.2, 3.8);
      for (let f = 0; f < 4; f++) {
        const nx = [0, 1, 0, -1][f]!,
          nz = [1, 0, -1, 0][f]!,
          q = c.b;
        m.color(0xf2e6c8);
        q.window(f, nx * 1.92, 11.9, nz * 1.92, 2.5, 2.5);
        m.color(0x2a2420);
        q.window(f, nx * 1.93 - nz * 0.25, 12.2, nz * 1.93 + nx * 0.25, 0.14, 1.1);
        q.window(f, nx * 1.93, 12, nz * 1.93, 0.9, 0.14);
      }
      rows(0, 0, 1.8, [2.5, 5, 8], 0.7, 1.1);
      rows(1, 1.8, 0, [2.5, 5, 8], 0.7, 1.1);
      m.color(R);
      m.hip(0, 0, 3.8, 3.8, 13.5, 4.2, 0.45);
      m.color(A);
      m.lathe(0, 17.7, 0, 4, 0.14, 0.14, 2.2, SPIKE, Math.PI / 4);
      m.color(W2);
      m.box(3.4, 1.8, 0, 3.2, 3.6, 4);
      m.color(R2);
      m.gable(3.4, 0, false, 3.2, 4, 3.6, 1.6);
      m.color(STONE);
      m.box(4.2, 5.3, 0.8, 0.7, 2.4, 0.7);
      rows(0, 3.4, 2, [1.9], 0.8, 1);
      break;
    }
    case 'campanile': {
      m.color(W);
      m.box(-1.6, 1.8, 0, 6, 3.6, 4.4);
      m.color(R);
      m.gable(-1.6, 0, true, 6, 4.4, 3.6, 2);
      rows(0, -3, 2.2, [1.9], 0.8, 1.2);
      rows(0, -0.4, 2.2, [1.9], 0.8, 1.2);
      m.color(W2);
      m.box(3, 5.5, 0, 2.8, 11, 2.8);
      rows(0, 3, 1.4, [3, 6], 0.7, 1.3);
      m.color(PANE);
      m.box(3, 12, 0, 2.2, 2.2, 2.2);
      m.color(W);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) m.box(3 + sx * 1.2, 12, sz * 1.2, 0.5, 2.2, 0.5);
      m.box(3, 13.2, 0, 3.1, 0.3, 3.1);
      m.color(R);
      m.hip(3, 0, 2.8, 2.8, 13.35, 3.6, 0.35);
      m.color(A);
      m.box(3, 17.7, 0, 0.14, 1.2, 0.14);
      m.box(3, 17.9, 0, 0.7, 0.14, 0.14);
      m.color(DOOR);
      m.window(0, -1.6, 1, 2.2, 1.4, 2);
      break;
    }
    case 'mud-mosque': {
      m.color(W);
      m.box(0, 3.1, 0, 8, 6.2, 6.4);
      m.color(A);
      m.box(0, 6.35, 0, 8.2, 0.3, 6.6);
      for (let f = 0; f < 3; f++) {
        const x = (f - 1) * 3.2;
        m.color(W2);
        m.lathe(
          x,
          0,
          3.7,
          4,
          0.95 * SQ2,
          0.95 * SQ2,
          8.2,
          [
            [1, 0],
            [0.72, 1],
          ],
          Math.PI / 4,
        );
        m.color(A);
        m.lathe(x, 8.2, 3.7, 6, 0.55, 0.55, 1.1, [
          [1, 0],
          [0.8, 0.5],
          [0, 1],
        ]);
      }
      for (const sx of [-1, 1]) {
        m.color(W2);
        m.lathe(
          sx * 3.7,
          0,
          -3.2,
          4,
          1.2 * SQ2,
          1.2 * SQ2,
          9,
          [
            [1, 0],
            [0.65, 1],
          ],
          Math.PI / 4,
        );
        m.color(A);
        m.lathe(sx * 3.7, 9, -3.2, 6, 0.65, 0.65, 1.3, [
          [1, 0],
          [0.8, 0.5],
          [0, 1],
        ]);
      }
      m.color(DOOR);
      m.window(0, 0, 1.6, 3.25, 2.2, 3.2);
      m.color(STONE);
      for (let row = 0; row < 2; row++)
        for (let i = 0; i < 5; i++) {
          const t = -3 + i * 1.5;
          m.box(4.2, 2.6 + row * 2, t * 0.9, 0.9, 0.15, 0.15);
          m.box(-4.2, 2.6 + row * 2, t * 0.9, 0.9, 0.15, 0.15);
          m.box(t * 1.1, 2.6 + row * 2, -3.4, 0.15, 0.15, 0.9);
        }
      rows(1, 4, -1.5, [3.8], 0.5, 1);
      rows(3, -4, 1.5, [3.8], 0.5, 1);
      break;
    }
    case 'giant-mushroom': {
      m.color(W);
      m.lathe(
        0,
        0,
        0,
        8,
        1,
        1,
        1,
        [
          [2.5, 0],
          [1.8, 3],
          [1.6, 7],
          [1.9, 10.4],
          [0, 10.4],
        ],
        Math.PI / 2 - Math.PI / 8,
      );
      m.color(R);
      m.lathe(0, 10.2, 0, 12, 1, 1, 1, [
        [1.9, 0],
        [7.2, -0.6],
        [7.4, 0],
        [6.1, 2],
        [3.6, 3.5],
        [0, 4.2],
      ]);
      m.color(A);
      for (let i = 0; i < 5; i++) {
        const a = i * 2.4 + 0.5,
          rr = 2 + (i % 3) * 1.4,
          y = 10.2 + (i % 3 === 0 ? 3.4 : i % 3 === 1 ? 2.4 : 1.5);
        m.lathe(Math.cos(a) * rr, y, Math.sin(a) * rr, 6, 1, 1, 1, [
          [1, 0],
          [0.6, 0.4],
          [0, 0.5],
        ]);
      }
      m.color(DOOR);
      m.window(0, 0, 1.2, 2.2, 1.2, 2.2);
      rows(0, 0, 1.95, [4.5, 7.2], 0.7, 0.9);
      rows(1, 1.8, 0, [5], 0.7, 0.9);
      rows(3, -1.8, 0, [6], 0.7, 0.9);
      break;
    }
  }
}

/** Height of the landmark mound above the island plateau (islands.ts builds it for city islands). */
export const MOUND_H = 1.6;

export interface Town {
  group: Group;
  body: Mesh;
  outline: Mesh | null;
}

export interface TownKit {
  /** Every material the kit owns (shared by all towns; never disposed per city). */
  materials: ReadonlySet<ShaderMaterial>;
  /** 0 = day, 1 = night: window glow. No-op when unchanged. */
  setNight(f: number): void;
  /** `ox`, `oz` = the island centre in world coordinates (geometry is island-local). */
  create(city: City, ox: number, oz: number, outline: boolean): Town;
  /** Add / remove the outline hull. */
  setOutline(t: Town, on: boolean): void;
  dispose(): void;
}

export function createTownKit(): TownKit {
  const body = toonMat(0xffffff, { vertexColors: true });
  const mats = new Set<ShaderMaterial>([body]);
  const wins = new Map<ThemeId, ShaderMaterial>(),
    glow: { mat: ShaderMaterial; r: number; g: number; b: number }[] = [];
  let night = 0;
  const apply = (e: (typeof glow)[number]): void => {
    (e.mat.uniforms['uEmissive']!.value as { setRGB(r: number, g: number, b: number): void }).setRGB(
      e.r * night,
      e.g * night,
      e.b * night,
    );
  };
  const winMat = (t: Theme): ShaderMaterial => {
    let m = wins.get(t.id);
    if (!m) {
      m = toonMat(PANE);
      wins.set(t.id, m);
      mats.add(m);
      const e = {
        mat: m,
        r: (t.windowColor >> 16) / 255,
        g: ((t.windowColor >> 8) & 255) / 255,
        b: (t.windowColor & 255) / 255,
      };
      glow.push(e);
      apply(e);
    }
    return m;
  };
  const geo = (pos: number[], col: number[] | null): BufferGeometry => {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    if (col) g.setAttribute('color', new Float32BufferAttribute(col, 3));
    return flat(g);
  };
  const addOutline = (t: Town): void => {
    let og = t.body.geometry.clone();
    og.deleteAttribute('normal');
    og.deleteAttribute('color');
    og = mergeVertices(og, 1e-3);
    og.computeVertexNormals();
    const o = new Mesh(og, outlineMat(0.08, body.uniforms['uFogMul']! as { value: number }));
    o.frustumCulled = false;
    t.body.add(o);
    t.outline = o;
  };
  return {
    materials: mats,
    setNight(f) {
      if (f === night) return;
      night = f;
      for (let i = 0; i < glow.length; i++) apply(glow[i]!);
    },
    create(city, ox, oz, outline) {
      const theme = THEMES[city.theme],
        c: Ctx = { b: new Mesher(), w: new Mesher(), theme },
        lm = city.landmark;
      const ribbon = theme.id === 'neon';
      for (const b of city.buildings) building(c, b, ox, oz, ribbon);
      landmark(c, lm, lm.x - ox, lm.y + MOUND_H - 0.1, lm.z - oz);
      const group = new Group(),
        bodyMesh = new Mesh(geo(c.b.pos, c.b.col), body);
      group.add(bodyMesh, new Mesh(geo(c.w.pos, null), winMat(theme)));
      const t: Town = { group, body: bodyMesh, outline: null };
      if (outline) addOutline(t);
      return t;
    },
    setOutline(t, on) {
      if (on && !t.outline) addOutline(t);
      else if (!on && t.outline) {
        t.body.remove(t.outline);
        t.outline.geometry.dispose();
        (t.outline.material as ShaderMaterial).dispose();
        t.outline = null;
      }
    },
    dispose() {
      for (const m of mats) m.dispose();
    },
  };
}
