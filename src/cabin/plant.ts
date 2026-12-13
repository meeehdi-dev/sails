/**
 * The windowsill plant: a procedural low-poly model per species and stage, built from the species' parameters (plant/species.ts).
 * `sync` rebuilds only when species, stage or lushness change (a few times a day at most), disposing what it replaces;
 * `update` only sways the body and animates a pooled watering sparkle, with no allocations.
 */
import {
  BoxGeometry,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  Mesh,
  OctahedronGeometry,
  Path,
  Quaternion,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  Vector3,
  type Object3D,
  type ShaderMaterial,
} from 'three';
import { CABIN_LAYER } from '../render/toon.ts';
import type { Species } from '../plant/species.ts';
import type { Kit } from './kit.ts';

export interface PlantView {
  /** `lush` 0..2. `species` null = empty pot. Cheap when nothing changed. */
  sync(species: Species | null, stage: number, lush: number): void;
  /** A little watering: drops fall, sparkles rise (about 1.6 s). */
  sparkle(): void;
  update(dt: number, T: number): void;
  dispose(): void;
}

interface Anchor {
  x: number;
  y: number;
  z: number;
  /** Unit direction the bloom faces. */
  nx: number;
  ny: number;
  nz: number;
}
interface Built {
  anchors: Anchor[];
  /** Bloom size: the flower's diameter in metres. */
  bs: number;
}

const UP = new Vector3(0, 1, 0),
  _a = new Vector3(),
  _b = new Vector3(),
  _q = new Quaternion();
const TAU = Math.PI * 2;
/** Per stage: how big the plant is (the sprout is a small copy of the leaf stage). */
const SCALE = [0, 0.4, 0.85, 0.95, 1, 1];
/** The sill is far from the camera: the plant is a little larger than life. */
const BIG = 1.3;
const SPARKS = 8,
  DROPS = 4,
  SPARK_S = 1.6;

export function createPlantView(
  kit: Kit,
  parent: Object3D,
  at: readonly [number, number, number],
  reduced: { matches: boolean },
): PlantView {
  const body = new Group();
  body.position.set(at[0], at[1], at[2]);
  parent.add(body);
  const mats = new Map<string, ShaderMaterial>(),
    mat = (color: number, glow = 0): ShaderMaterial => {
      const key = `${color}:${glow}`;
      let m = mats.get(key);
      if (!m) mats.set(key, (m = kit.mat(color, glow ? { emissive: glow } : {})));
      return m;
    };
  let key = '',
    pop = 1,
    spark = 0;

  // --- the watering sparkle (pooled; hidden when idle) ---
  const fx = new Group();
  fx.visible = false;
  body.add(fx);
  const glowMat = mat(0xdff6ff, 0x9fd8f0),
    dropMat = mat(0x6fc4e8, 0x1a5a7a);
  const sparks: Mesh[] = [],
    drops: Mesh[] = [];
  for (let i = 0; i < SPARKS; i++) sparks.push(kit.part(fx, new OctahedronGeometry(0.014, 0), glowMat, 0));
  for (let i = 0; i < DROPS; i++) {
    const d = kit.part(fx, new SphereGeometry(0.011, 5, 4), dropMat, 0);
    d.scale.y = 1.5;
    drops.push(d);
  }
  fx.traverse((o) => o.layers.set(CABIN_LAYER));

  const grp = (p: Object3D, x = 0, y = 0, z = 0): Group => {
    const g = new Group();
    g.position.set(x, y, z);
    p.add(g);
    return g;
  };
  const put = (
    p: Object3D,
    geo: BufferGeometry,
    m: ShaderMaterial,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    ink = 0.004,
  ): Mesh => {
    const mesh = kit.part(p, geo, m, ink);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    return mesh;
  };
  /** A rod between two points. */
  const rod = (
    p: Object3D,
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    r0: number,
    r1: number,
    m: ShaderMaterial,
  ): void => {
    _a.set(x1 - x0, y1 - y0, z1 - z0);
    const len = _a.length();
    const mesh = kit.part(p, new CylinderGeometry(r1, r0, len, 5), m, 0.003);
    mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    mesh.quaternion.setFromUnitVectors(UP, _a.divideScalar(len));
  };
  const blob = (p: Object3D, r: number, x: number, y: number, z: number, m: ShaderMaterial, sy = 0.8): void => {
    put(p, new IcosahedronGeometry(r, 0), m, x, y, z, 0, x * 7 + z * 5, 0, 0.004).scale.set(1, sy, 1);
  };
  /** An anchor on the surface of a blob / cone at angle `a`. */
  const surf = (cx: number, cy: number, cz: number, r: number, a: number, up: number): Anchor => {
    const nx = Math.cos(a),
      nz = Math.sin(a),
      l = Math.hypot(1, up);
    return { x: cx + nx * r, y: cy + up * r * 0.6, z: cz + nz * r, nx: nx / l, ny: up / l, nz: nz / l };
  };
  /** A flat shape bent into an arch along +y (leaf, frond): x width, y length, bends toward +z. */
  const arch = (s: Shape, bend: number): BufferGeometry => {
    const g = new ShapeGeometry(s, 6),
      pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) + pos.getY(i) * pos.getY(i) * bend);
    return g;
  };
  const leafShape = (len: number, w: number): Shape => {
    const s = new Shape();
    s.moveTo(0, 0);
    s.quadraticCurveTo(w, len * 0.35, 0, len);
    s.quadraticCurveTo(-w, len * 0.35, 0, 0);
    return s;
  };
  /** Rotates an arched leaf (built along +y, bending toward +z) to point away from the pot at yaw `a` and `lean` from vertical. */
  const leaf = (
    p: Object3D,
    geo: BufferGeometry,
    m: ShaderMaterial,
    x: number,
    y: number,
    z: number,
    a: number,
    lean: number,
  ): Mesh => {
    const mesh = put(p, geo, m, x, y, z, 0, 0, 0, 0.004);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.set(lean, Math.atan2(Math.cos(a), Math.sin(a)), 0);
    return mesh;
  };

  // --- kinds: each fills `g` (unit scale) and returns where blooms go ---
  const KINDS: Record<Species['kind'], (g: Group, sp: Species, lush: number) => Built> = {
    bonsai(g, sp, lush) {
      const trunk = mat(sp.stem);
      rod(g, 0, 0, 0, 0.02, 0.1, 0, 0.022, 0.017, trunk);
      rod(g, 0.02, 0.1, 0, -0.025, 0.19, 0.01, 0.017, 0.011, trunk);
      rod(g, 0.02, 0.08, 0, 0.08, 0.17, -0.02, 0.011, 0.007, trunk);
      const L: [number, number, number, number][] = [
        [-0.06, 0.24, 0.015, 0.085],
        [0.085, 0.2, -0.02, 0.07],
        [0, 0.31, -0.005, 0.075],
        [0.0, 0.2, 0.09, 0.055],
        [0.03, 0.23, -0.09, 0.055],
      ];
      const anchors: Anchor[] = [];
      for (let i = 0; i < 3 + lush; i++) {
        const [x, y, z, r] = L[i]!;
        blob(g, r, x, y, z, mat(i % 2 ? sp.leaf2 : sp.leaf));
        for (let j = 0; j < 3; j++) anchors.push(surf(x, y, z, r * 0.95, i * 1.3 + j * 2.1, j === 0 ? 1.4 : 0.5));
      }
      return { anchors, bs: 0.05 };
    },
    conifer(g, sp, lush) {
      rod(g, 0, 0, 0, 0, 0.06, 0, 0.02, 0.018, mat(sp.stem));
      const n = 3 + lush,
        anchors: Anchor[] = [];
      for (let i = 0; i < n; i++) {
        const r = 0.13 - i * (0.09 / n),
          h = 0.1,
          y = 0.05 + i * 0.07;
        put(g, new ConeGeometry(r, h, 7), mat(i % 2 ? sp.leaf2 : sp.leaf), 0, y + h / 2, 0, 0, i * 0.5, 0, 0.005);
        anchors.push(surf(0, y + 0.03, 0, r * 0.7, i * 2.3, 0.7), surf(0, y + 0.03, 0, r * 0.7, i * 2.3 + 3.1, 0.7));
      }
      put(g, new ConeGeometry(0.02, 0.05, 5), mat(sp.flower), 0, 0.05 + n * 0.07 + 0.065, 0, 0, 0, 0, 0.003); // a little star at the tip
      return { anchors, bs: 0.045 };
    },
    cactus(g, sp, lush) {
      const body = mat(sp.leaf),
        spine = mat(sp.stem);
      put(g, new CylinderGeometry(0.062, 0.068, 0.24, 7), body, 0, 0.12, 0, 0, 0, 0, 0.005);
      put(g, new SphereGeometry(0.062, 7, 4, 0, TAU, 0, Math.PI / 2), mat(sp.leaf2), 0, 0.24, 0, 0, 0, 0, 0.005);
      const anchors: Anchor[] = [{ x: 0, y: 0.31, z: 0, nx: 0, ny: 1, nz: 0 }];
      const arms: [number, number, number][] = [
        [-1, 0.11, 0.1],
        [1, 0.16, 0.08],
        [-1, 0.2, 0.05],
      ];
      for (let i = 0; i < 1 + lush; i++) {
        const [s, y, up] = arms[i]!,
          out = 0.062 + 0.07;
        put(g, new CylinderGeometry(0.03, 0.03, 0.09, 6), body, s * (0.062 + 0.04), y, 0, 0, 0, Math.PI / 2, 0.004);
        put(g, new CylinderGeometry(0.03, 0.032, up + 0.06, 6), body, s * out, y + (up + 0.06) / 2, 0, 0, 0, 0, 0.004);
        put(
          g,
          new SphereGeometry(0.03, 6, 4, 0, TAU, 0, Math.PI / 2),
          mat(sp.leaf2),
          s * out,
          y + up + 0.06,
          0,
          0,
          0,
          0,
          0.004,
        );
        anchors.push({ x: s * out, y: y + up + 0.11, z: 0, nx: 0, ny: 1, nz: 0 });
      }
      for (let i = 0; i < 9; i++) {
        const a = i * 2.4,
          y = 0.04 + (i % 5) * 0.04;
        put(
          g,
          new ConeGeometry(0.006, 0.03, 3),
          spine,
          Math.cos(a) * 0.068,
          y,
          Math.sin(a) * 0.068,
          Math.sin(a) * 1.3,
          0,
          -Math.cos(a) * 1.3,
          0,
        );
      }
      return { anchors, bs: 0.075 };
    },
    mushroom(g, sp, lush) {
      const stem = mat(sp.stem),
        cap = mat(sp.leaf, sp.glowLeaf),
        cap2 = mat(sp.leaf2, sp.glowLeaf),
        dot = mat(sp.flower, sp.glowFlower);
      const C: [number, number, number, number][] = [
        [0, 0, 0, 1],
        [0.105, 0.0, 0.04, 0.6],
        [-0.09, 0.0, -0.055, 0.5],
      ];
      const anchors: Anchor[] = [];
      for (let i = 0; i < 1 + lush; i++) {
        const [x, , z, s] = C[i]!,
          h = 0.1 * s,
          r = 0.105 * s;
        put(g, new CylinderGeometry(0.026 * s, 0.034 * s, h, 6), stem, x, h / 2, z, 0, 0, 0, 0.004);
        put(g, new SphereGeometry(r, 8, 5, 0, TAU, 0, Math.PI / 2), i ? cap2 : cap, x, h, z, 0, 0, 0, 0.005).scale.y =
          0.75;
        put(g, new CylinderGeometry(r, r * 0.9, 0.012, 8), stem, x, h - 0.002, z, 0, 0, 0, 0);
        for (let j = 0; j < 4; j++) {
          const a = j * 1.6 + i;
          put(
            g,
            new IcosahedronGeometry(0.014 * s, 0),
            dot,
            x + Math.cos(a) * r * 0.55,
            h + r * 0.55,
            z + Math.sin(a) * r * 0.55,
            0,
            0,
            0,
            0,
          ).scale.y = 0.4;
        }
        anchors.push({ x, y: h + r * 0.75, z, nx: 0, ny: 1, nz: 0 });
      }
      return { anchors, bs: 0.055 };
    },
    monstera(g, sp, lush) {
      const lm = mat(sp.leaf),
        lm2 = mat(sp.leaf2),
        st = mat(sp.stem);
      const heart = new Shape();
      heart.moveTo(0, 0);
      heart.bezierCurveTo(-0.06, -0.04, -0.15, 0.02, -0.12, 0.1);
      heart.bezierCurveTo(-0.1, 0.17, -0.04, 0.2, 0, 0.23);
      heart.bezierCurveTo(0.04, 0.2, 0.1, 0.17, 0.12, 0.1);
      heart.bezierCurveTo(0.15, 0.02, 0.06, -0.04, 0, 0);
      for (const s of [-1, 1])
        for (const [hx, hy] of [
          [0.065, 0.07],
          [0.075, 0.135],
        ] as const) {
          const h = new Path();
          h.absellipse(s * hx, hy, 0.022, 0.011, 0, TAU, true, s * 0.5);
          heart.holes.push(h);
        }
      const n = 2 + lush;
      for (let i = 0; i < n; i++) {
        const a = i * (TAU / n) + 0.6,
          out = 0.07 + (i % 2) * 0.04,
          h = 0.17 + (i % 3) * 0.04;
        rod(g, 0, 0, 0, Math.cos(a) * out, h, Math.sin(a) * out, 0.012, 0.008, st);
        leaf(g, new ShapeGeometry(heart, 6), i % 2 ? lm2 : lm, Math.cos(a) * out, h, Math.sin(a) * out, a, -1.0);
      }
      rod(g, 0, 0, 0, 0.01, 0.27, 0, 0.008, 0.006, st);
      return { anchors: [{ x: 0.01, y: 0.27, z: 0, nx: 0, ny: 1, nz: 0 }], bs: 0.1 };
    },
    lily(g, sp, lush) {
      const stem = mat(sp.stem);
      const n = 3 + lush,
        anchors: Anchor[] = [];
      for (let i = 0; i < n; i++) {
        const a = i * 2.1 + 0.4,
          r = 0.085;
        put(
          g,
          new CylinderGeometry(0.1, 0.1, 0.012, 9),
          mat(i % 2 ? sp.leaf2 : sp.leaf),
          Math.cos(a) * r,
          0.02 + i * 0.006,
          Math.sin(a) * r,
          0,
          a,
          0.08,
          0.004,
        );
      }
      for (let i = 0; i < 1 + lush; i++) {
        const a = i * 2.4 + 1.2,
          x = Math.cos(a) * 0.03,
          z = Math.sin(a) * 0.03,
          h = 0.2 + i * 0.05;
        rod(g, 0, 0, 0, x, h, z, 0.01, 0.007, stem);
        anchors.push({ x, y: h, z, nx: x * 2, ny: 1, nz: z * 2 });
      }
      return { anchors, bs: 0.15 };
    },
    shrub(g, sp, lush) {
      const stem = mat(sp.stem),
        n = sp.stems ?? 4,
        anchors: Anchor[] = [];
      if (sp.bulb) put(g, new IcosahedronGeometry(0.065, 0), stem, 0, 0.035, 0, 0, 0.3, 0, 0.005).scale.set(1, 0.85, 1);
      const small = (sp.size ?? 1) < 0.8,
        lr = small ? 0.02 : 0.034;
      for (let i = 0; i < n; i++) {
        const a = i * (TAU / n) + 0.3,
          ca = Math.cos(a),
          sa = Math.sin(a),
          h = (sp.bulb ? 0.14 : small ? 0.13 : 0.2) + (i % 3) * 0.035,
          o1 = (small ? 0.07 : 0.05) + (i % 2) * 0.02,
          o2 = sp.drape ? 0.2 : o1 + (small ? 0.04 : 0.06),
          h2 = sp.drape ? h - 0.06 : h + 0.07;
        const y0 = sp.bulb ? 0.07 : 0;
        rod(g, ca * 0.012, y0, sa * 0.012, ca * o1, h, sa * o1, 0.01, 0.007, stem);
        rod(g, ca * o1, h, sa * o1, ca * o2, h2, sa * o2, 0.007, 0.005, stem);
        const lm = mat(i % 2 ? sp.leaf2 : sp.leaf);
        const nl = (small ? 3 : 2) + lush;
        for (let j = 0; j < nl; j++) {
          const t = (j + 1) / (nl + 0.5),
            x = ca * (o1 + (o2 - o1) * t),
            y = h + (h2 - h) * t - 0.01,
            z = sa * (o1 + (o2 - o1) * t);
          put(g, new IcosahedronGeometry(lr, 0), lm, x + sa * 0.025, y, z - ca * 0.025, 0, a + j, 0, 0.003).scale.set(
            1,
            0.4,
            1.5,
          );
          put(
            g,
            new IcosahedronGeometry(lr, 0),
            lm,
            x - sa * 0.025,
            y - 0.01,
            z + ca * 0.025,
            0,
            a - j,
            0,
            0.003,
          ).scale.set(1, 0.4, 1.5);
        }
        anchors.push({
          x: ca * o2,
          y: h2 + (sp.drape ? 0.0 : 0.02),
          z: sa * o2,
          nx: ca * 0.5,
          ny: sp.drape ? 0.2 : 1,
          nz: sa * 0.5,
        });
        if (!small || i % 2 === 0)
          anchors.push({ x: ca * (o1 + 0.01), y: h + 0.02, z: sa * (o1 + 0.01), nx: ca * 0.4, ny: 1, nz: sa * 0.4 });
      }
      return { anchors, bs: 0.06 * (sp.size ?? 1) };
    },
    fern(g, sp, lush) {
      const n = 5 + lush * 2,
        anchors: Anchor[] = [],
        st = mat(sp.stem);
      const frond = new Shape();
      const L = 0.3,
        W = 0.055,
        T = 6;
      frond.moveTo(0, 0);
      for (let i = 1; i <= T; i++) frond.lineTo(W * (1 - (i / T) ** 2) * (i % 2 ? 1 : 0.6), (i / T) * L);
      for (let i = T; i >= 1; i--) frond.lineTo(-W * (1 - (i / T) ** 2) * (i % 2 ? 1 : 0.6), (i / T) * L);
      frond.lineTo(0, 0);
      for (let i = 0; i < n; i++) {
        const a = i * 2.4 + 0.2,
          s = 0.75 + (i % 3) * 0.15;
        leaf(
          g,
          arch(frond, 1.6),
          mat(i % 2 ? sp.leaf2 : sp.leaf),
          Math.cos(a) * 0.015,
          0.01,
          Math.sin(a) * 0.015,
          a,
          0.9 - (i % 3) * 0.2,
        ).scale.setScalar(s);
      }
      for (let i = 0; i < 2 + lush; i++) {
        const a = i * 2.4 + 1,
          x = Math.cos(a) * 0.035,
          z = Math.sin(a) * 0.035;
        rod(g, 0, 0, 0, x, 0.2 + i * 0.03, z, 0.006, 0.005, st);
        anchors.push({ x, y: 0.2 + i * 0.03, z, nx: x * 2, ny: 1, nz: z * 2 });
      }
      return { anchors, bs: 0.06 };
    },
    orchid(g, sp, lush) {
      const st = mat(sp.stem),
        anchors: Anchor[] = [];
      const strap = leafShape(0.26, 0.032);
      for (let i = 0; i < 3 + lush; i++) {
        const a = i * 1.9 + 0.5;
        leaf(
          g,
          arch(strap, 2.2),
          mat(i % 2 ? sp.leaf2 : sp.leaf),
          Math.cos(a) * 0.01,
          0.01,
          Math.sin(a) * 0.01,
          a,
          0.6 + (i % 2) * 0.2,
        );
      }
      // the spike arches up and over
      const P: [number, number, number][] = [
        [0, 0, 0],
        [0.02, 0.15, 0.01],
        [0.07, 0.29, 0.01],
        [0.15, 0.36, 0.01],
      ];
      for (let i = 0; i < 3; i++) rod(g, ...P[i]!, ...P[i + 1]!, 0.007, 0.005, st);
      const k = 5 + lush;
      for (let i = 0; i < k; i++) {
        const t = 0.3 + (i / k) * 0.7,
          seg = Math.min(2, Math.floor(t * 3)),
          u = t * 3 - seg,
          p0 = P[seg]!,
          p1 = P[seg + 1]!;
        anchors.push({
          x: p0[0] + (p1[0] - p0[0]) * u,
          y: p0[1] + (p1[1] - p0[1]) * u,
          z: p0[2] + (p1[2] - p0[2]) * u + 0.01,
          nx: 0.2,
          ny: 0.3,
          nz: i % 2 ? 1 : -1,
        });
      }
      return { anchors, bs: 0.065 };
    },
  };

  // --- blooms ---
  /** A group at the anchor, its +y along the anchor's direction, scaled by `s`. */
  const placed = (p: Object3D, an: Anchor, s: number): Group => {
    const g = grp(p, an.x, an.y, an.z);
    _b.set(an.nx, an.ny, an.nz).normalize();
    g.quaternion.copy(_q.setFromUnitVectors(UP, _b));
    g.scale.setScalar(s);
    return g;
  };
  const bloom = (p: Object3D, sp: Species, an: Anchor, s: number): void => {
    const g = placed(p, an, s);
    const m = mat(sp.flower, sp.glowFlower),
      c = mat(sp.center, sp.glowFlower);
    if (sp.bloom === 'petals') {
      for (let i = 0; i < 5; i++) {
        const pv = grp(g);
        pv.rotation.y = (i / 5) * TAU;
        put(pv, new SphereGeometry(0.5, 5, 3), m, 0, 0, 0.36, 0.25, 0, 0, 0.03).scale.set(0.5, 0.18, 0.62);
      }
      put(g, new SphereGeometry(0.2, 5, 4), c, 0, 0.06, 0, 0, 0, 0, 0.03);
    } else if (sp.bloom === 'lotus') {
      for (let ring = 0; ring < 2; ring++)
        for (let i = 0; i < 6 - ring; i++) {
          const pv = grp(g);
          pv.rotation.y = (i / (6 - ring)) * TAU + ring * 0.5;
          put(
            pv,
            new SphereGeometry(0.5, 5, 3),
            m,
            0,
            0.3 - ring * 0.1,
            0.34 - ring * 0.14,
            0.9 - ring * 0.6,
            0,
            0,
            0.03,
          ).scale.set(0.42, 0.75, 0.13);
        }
      put(g, new ConeGeometry(0.15, 0.35, 5), c, 0, 0.2, 0, 0, 0, 0, 0.03);
    } else if (sp.bloom === 'spathe') {
      put(g, new CylinderGeometry(0.5, 0.12, 1.1, 6, 1, true), m, 0, 0.55, 0, 0.15, 0, 0, 0.02);
      put(g, new CylinderGeometry(0.1, 0.1, 0.9, 5), c, 0, 0.5, 0.05, 0.15, 0, 0, 0.02);
    } else {
      put(g, new CylinderGeometry(0.42, 0.42, 0.14, 8), m, 0, 0, 0, 0, 0, 0, 0.03);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        put(g, new BoxGeometry(0.2, 0.14, 0.2), m, Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5, 0, -a, 0, 0.03);
      }
      put(g, new CylinderGeometry(0.16, 0.16, 0.2, 6), c, 0, 0.05, 0, 0, 0, 0, 0.03);
    }
  };
  const budAt = (p: Object3D, sp: Species, an: Anchor, s: number): void => {
    const g = placed(p, an, s);
    put(g, new ConeGeometry(0.28, 0.8, 5), mat(sp.bud, sp.glowFlower), 0, 0.4, 0, 0, 0, 0, 0.03);
    put(g, new SphereGeometry(0.2, 5, 3), mat(sp.leaf2), 0, 0.02, 0, 0, 0, 0, 0.03).scale.y = 0.6;
  };
  const podsAt = (p: Object3D, sp: Species, an: Anchor, s: number): void => {
    const g = placed(p, an, s);
    const m = mat(sp.seed, sp.glowFlower ? sp.glowFlower >> 1 : 0);
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1;
      put(g, new IcosahedronGeometry(0.2, 0), m, Math.cos(a) * 0.2, 0.05 + i * 0.12, Math.sin(a) * 0.2, 0, a, 0, 0.03);
    }
  };

  function build(sp: Species | null, stage: number, lush: number): void {
    for (let i = body.children.length - 1; i >= 0; i--) {
      const c = body.children[i]!;
      if (c === fx) continue;
      kit.release(c);
      c.removeFromParent();
    }
    if (!sp) return;
    const g = grp(body);
    if (stage === 0) {
      put(
        g,
        new SphereGeometry(0.06, 7, 4, 0, TAU, 0, Math.PI / 2),
        mat(0x4a301c),
        0,
        -0.005,
        0,
        0,
        0,
        0,
        0.003,
      ).scale.y = 0.4;
      put(g, new IcosahedronGeometry(0.018, 0), mat(sp.seed), 0.004, 0.02, 0, 0.3, 0.5, 0.2, 0.003).scale.set(
        0.7,
        1.2,
        0.7,
      );
    } else {
      const built = KINDS[sp.kind](g, sp, lush);
      g.scale.setScalar(SCALE[stage]!);
      if (stage >= 3) {
        const n = Math.ceil(built.anchors.length * (0.5 + 0.25 * lush)),
          s = built.bs / SCALE[stage]!;
        // spread the shown ones over the whole list, not only its start
        for (let i = 0; i < n; i++) {
          const an = built.anchors[Math.floor((i * built.anchors.length) / n)]!;
          if (stage === 3) budAt(g, sp, an, s * 0.55);
          else if (stage === 4) bloom(g, sp, an, s);
          else podsAt(g, sp, an, s * 0.5);
        }
      }
    }
    g.traverse((o) => o.layers.set(CABIN_LAYER));
    pop = 0;
  }

  return {
    sync(sp, stage, lush) {
      const k = `${sp?.id ?? ''}|${stage}|${lush}`;
      if (k === key) return;
      const first = key === '';
      key = k;
      build(sp, stage, lush);
      if (first) pop = 1;
    },
    sparkle() {
      spark = SPARK_S;
    },
    update(dt, T) {
      if (pop < 1) pop = Math.min(1, pop + dt / 0.55);
      const e = reduced.matches ? 1 : 1 - (1 - pop) * (1 - pop);
      body.scale.set(BIG * (0.8 + 0.2 * e), BIG * (0.6 + 0.4 * e), BIG * (0.8 + 0.2 * e));
      body.rotation.z = reduced.matches ? 0 : Math.sin(T * 0.9) * 0.012;
      fx.visible = spark > 0;
      if (spark <= 0) return;
      spark = Math.max(0, spark - dt);
      const u = SPARK_S - spark; // seconds since the start
      for (let i = 0; i < DROPS; i++) {
        const d = drops[i]!,
          v = (u - i * 0.07) / 0.35;
        d.visible = v > 0 && v < 1;
        d.position.set(Math.cos(i * 1.7) * 0.03, 0.34 - v * 0.33, Math.sin(i * 1.7) * 0.03);
      }
      for (let i = 0; i < SPARKS; i++) {
        const sk = sparks[i]!,
          v = (u - 0.3 - i * 0.07) / 0.9;
        sk.visible = v > 0 && v < 1;
        const a = i * 0.9 + v;
        sk.position.set(
          Math.cos(a) * (0.05 + (i % 3) * 0.025),
          0.05 + v * 0.22,
          Math.sin(a) * (0.05 + (i % 3) * 0.025),
        );
        sk.scale.setScalar(Math.sin(v * Math.PI) * (0.8 + 0.4 * ((i + 1) % 2)));
        sk.rotation.y = a * 3;
      }
    },
    dispose() {
      kit.release(body);
      body.removeFromParent();
    },
  };
}
