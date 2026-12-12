// Low-poly 3D fish from the shared shape (fishing/shape.ts): a lofted body plus extruded fins, flat-shaded, painted per face
// (back / belly / accent + pattern) in vertex colours, with a per-vertex glow weight for the night.
// Fish are 1 unit long, nose toward -z, y up (like the wildlife models): scale the mesh to the size you want.
// ONE shared material serves every species: the toon material in the world (fishToon), the cabin material in the cabin.
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  ExtrudeGeometry,
  IcosahedronGeometry,
  Matrix4,
  Mesh,
  Shape,
  type ShaderMaterial,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { outlineMat, toonMat } from '../render/toon.ts';
import { fishOutline, halfThickness, patternWeight, profile, type Fin } from './shape.ts';
import type { FishShape, Species } from './species.ts';

type Rgba = readonly [number, number, number, number];
type Paint = (x: number, y: number, z: number) => Rgba;

const SIDES = 8,
  SECTIONS = 20;
const rgb = (hex: number): [number, number, number] => [
  ((hex >> 16) & 255) / 255,
  ((hex >> 8) & 255) / 255,
  (hex & 255) / 255,
];
const mix = (a: readonly number[], b: readonly number[], t: number): [number, number, number] => [
  a[0]! + (b[0]! - a[0]!) * t,
  a[1]! + (b[1]! - a[1]!) * t,
  a[2]! + (b[2]! - a[2]!) * t,
];

/** Non-indexed, flat-normalled, painted per face (a hard band of colour per triangle, like the low-poly look wants). */
function painted(src: BufferGeometry, paint: Paint): BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src;
  if (g !== src) src.dispose();
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  const p = g.getAttribute('position'),
    n = p.count,
    col = new Float32Array(n * 3),
    gl = new Float32Array(n);
  for (let i = 0; i < n; i += 3) {
    const c = paint(
      (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3,
      (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3,
      (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3,
    );
    for (let k = 0; k < 3; k++) {
      col.set(c.slice(0, 3), (i + k) * 3);
      gl[i + k] = c[3];
    }
  }
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.setAttribute('aGlow', new BufferAttribute(gl, 1));
  return g;
}

function loft(s: FishShape): BufferGeometry {
  const pos: number[] = [];
  const rings: number[][] = [];
  for (let i = 0; i <= SECTIONS; i++) {
    const u = Math.sin((i / SECTIONS) * Math.PI * 0.5), // tail -> nose, dense at the nose
      z = 0.5 - u;
    if (i === SECTIONS) {
      rings.push([0, 0, z]);
      break;
    }
    const pr = profile(s, u),
      ht = halfThickness(s, u),
      r: number[] = [];
    for (let j = 0; j < SIDES; j++) {
      const a = (j / SIDES) * Math.PI * 2,
        sn = Math.sin(a);
      r.push(Math.cos(a) * ht, sn >= 0 ? sn * pr.top : sn * pr.bot, z);
    }
    rings.push(r);
  }
  const v = (r: number[], j: number): number[] => [r[j * 3]!, r[j * 3 + 1]!, r[j * 3 + 2]!];
  for (let i = 0; i < SECTIONS; i++) {
    const a = rings[i]!,
      b = rings[i + 1]!;
    for (let j = 0; j < SIDES; j++) {
      const k = (j + 1) % SIDES;
      if (i + 1 === SECTIONS) pos.push(...v(a, j), b[0]!, b[1]!, b[2]!, ...v(a, k));
      else pos.push(...v(a, j), ...v(b, j), ...v(a, k), ...v(a, k), ...v(b, j), ...v(b, k));
    }
  }
  // the tail end is closed by a fan to the middle
  const t = rings[0]!,
    cy = (profile(s, 0).top - profile(s, 0).bot) / 2;
  for (let j = 0; j < SIDES; j++) pos.push(...v(t, j), ...v(t, (j + 1) % SIDES), 0, cy, t[2]!);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  return g;
}

/** A thin extruded fin lying in the body's side plane (x = 0), mapped from shape (length, y) to (thickness, y, -length). */
function finGeo(f: Fin, depth: number): BufferGeometry {
  const sh = new Shape();
  f.ring.forEach(([x, y], i) => (i ? sh.lineTo(x, y) : sh.moveTo(x, y)));
  const g = new ExtrudeGeometry(sh, { depth, bevelEnabled: false, steps: 1, curveSegments: 1 });
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getZ(i) - depth / 2, p.getY(i), -p.getX(i));
  return g;
}

const _m = new Matrix4(),
  _r = new Matrix4();

function build(s: FishShape): BufferGeometry {
  const [back, belly, accent] = s.palette.map(rgb) as unknown as [number[], number[], number[]];
  const ol = fishOutline(s),
    hi = (c: readonly number[], w: number): Rgba => [c[0]!, c[1]!, c[2]!, w];
  const parts: BufferGeometry[] = [];
  parts.push(
    painted(loft(s), (_x, y, z) => {
      const u = 0.5 - z,
        p = profile(s, u),
        v = y >= 0 ? y / Math.max(p.top, 1e-4) : y / Math.max(p.bot, 1e-4);
      let c: number[] = v > 0.3 ? back : v > -0.2 ? mix(back, belly, 0.5) : belly;
      const w = patternWeight(s.pattern, u, v);
      if (w > 0) c = mix(c, accent, 0.5 + 0.4 * w);
      return [c[0]!, c[1]!, c[2]!, s.glow * (w > 0 ? 1 : 0.2)];
    }),
  );
  const fin = (f: Fin, depth: number): BufferGeometry => painted(finGeo(f, depth), () => hi(accent, s.glow * 0.85));
  parts.push(fin(ol.tail, 0.012), fin(ol.anal, 0.012));
  for (const d of ol.dorsal) parts.push(fin(d, 0.012));
  // pectoral fins: one per side, splayed out from the flank
  const ht = halfThickness(s, 0.68),
    y0 = ol.pectoral.ring[0]![1];
  for (const side of [1, -1]) {
    const g = finGeo(ol.pectoral, 0.01);
    _m.makeTranslation(side * ht * 0.9, y0, 0);
    _r.makeRotationZ(side * 0.7);
    g.applyMatrix4(_m.multiply(_r).multiply(new Matrix4().makeTranslation(0, -y0, 0)));
    parts.push(painted(g, () => hi(accent, s.glow * 0.7)));
  }
  // eyes: a cream ball with a dark pupil, both sides
  const e = ol.eye,
    ez = -e.x;
  for (const side of [1, -1]) {
    const x = side * halfThickness(s, 0.87) * 0.82;
    const ball = new IcosahedronGeometry(e.r, 1);
    ball.translate(x, e.y, ez);
    parts.push(painted(ball, () => [0.98, 0.96, 0.88, 0]));
    const pupil = new IcosahedronGeometry(e.r * 0.58, 0);
    pupil.translate(x + side * e.r * 0.5, e.y, ez - e.r * 0.15);
    parts.push(painted(pupil, () => [0.08, 0.06, 0.08, 0]));
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged;
}

/** Hull geometry for the outline: welded positions with smooth normals. */
function hull(g: BufferGeometry): BufferGeometry {
  const c = g.clone();
  for (const a of ['normal', 'color', 'aGlow']) c.deleteAttribute(a);
  const og = mergeVertices(c, 1e-3);
  c.dispose();
  og.computeVertexNormals();
  return og;
}

/** Geometry cache: each species is built once (and its outline hull), shared by every mesh of it. */
export interface FishGeos {
  get(sp: Species): { geo: BufferGeometry; hull: BufferGeometry };
  dispose(): void;
}
export function createFishGeos(): FishGeos {
  const cache = new Map<string, { geo: BufferGeometry; hull: BufferGeometry }>();
  return {
    get(sp) {
      let e = cache.get(sp.id);
      if (!e) {
        const geo = build(sp.shape);
        e = { geo, hull: hull(geo) };
        cache.set(sp.id, e);
      }
      return e;
    },
    dispose() {
      for (const e of cache.values()) {
        e.geo.dispose();
        e.hull.dispose();
      }
      cache.clear();
    },
  };
}

/** A fish mesh (length 1) with its ink hull as a child. `userData.species` carries the id for picking. */
export function fishMesh(geos: FishGeos, sp: Species, mat: ShaderMaterial, ink: ShaderMaterial): Mesh {
  const { geo, hull: h } = geos.get(sp);
  const m = new Mesh(geo, mat);
  m.userData['species'] = sp.id;
  const o = new Mesh(h, ink);
  o.frustumCulled = false;
  o.raycast = () => {};
  m.add(o);
  return m;
}

/** The world's one shared fish material pair (toon + ink hull), with the night glow. `wiggle` sways the tail in the shader. */
export function fishToon(wiggle: boolean): { mat: ShaderMaterial; ink: ShaderMaterial; dispose(): void } {
  const fx = wiggle ? { freq: 8, amp: 0.1, k: 6, halfLen: 0.5, zCenter: 0, phase: 0 } : undefined;
  const mat = toonMat(0xffffff, { vertexColors: true, side: DoubleSide, wiggle: fx });
  mat.defines['FISH'] = '';
  const ink = outlineMat(0.014, mat.uniforms['uFogMul']!, undefined, fx);
  return {
    mat,
    ink,
    dispose() {
      mat.dispose();
      ink.dispose();
    },
  };
}
