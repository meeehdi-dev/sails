/** Cabin materials and mesh helpers: banded toon shading from the swinging lamp, procedural planks, ink outlines, hover glow. */
import {
  AdditiveBlending,
  BackSide,
  Color,
  DoubleSide,
  Mesh,
  ShaderMaterial,
  Vector3,
  Vector4,
  type BufferGeometry,
  type Object3D,
  type Texture,
} from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { CABIN_F, CABIN_GLASS_F, CABIN_GLOW_F, CABIN_INK_F, CABIN_INK_V, CABIN_V } from '../shaders/index.ts';
import { flat } from '../render/toon.ts';
import { G } from '../uniforms.ts';

type U<T> = { value: T };
/** Uniforms shared by every cabin material (by reference). */
export interface CabinShared {
  uAmb: U<Color>;
  uLamp: U<Vector3>;
  uLampCol: U<Color>;
  uDayCol: U<Color>;
  uTime: U<number>;
  /** 0..1: dither fade of the whole cabin. */
  uAlpha: U<number>;
  /** Window light pool on the desk: x, z centre, x, z radius. */
  uPool: U<Vector4>;
  uRain: U<number>;
  uWet: U<number>;
}

export interface Planks {
  /** Unit direction across the planks and the plank width (m). */
  across: readonly [number, number, number];
  width: number;
  /** Unit direction along them and the board length (m). */
  along: readonly [number, number, number];
  length: number;
}
export interface MatOpts {
  emissive?: number;
  planks?: Planks;
  map?: Texture;
  /** Multiply by the geometry's vertex colours (the toy boats). */
  vertexColors?: boolean;
}

/** Materials tagged `hi` take the hover glow. */
export interface Kit {
  shared: CabinShared;
  mat(color: number, o?: MatOpts): ShaderMaterial;
  /** `rain` false (the tank, indoors) compiles the drops out. */
  glass(tint: number, base: number, rain?: boolean): ShaderMaterial;
  /** The one material (and ink hull) shared by every fish in the tank: vertex colours, tail sway, glow by night. */
  fish(): { mat: ShaderMaterial; ink: ShaderMaterial };
  /** Additive lamp halo material. */
  glow(): ShaderMaterial;
  /** Adds an outlined mesh (the outline never takes raycasts). `ink` 0 = no outline. */
  part(parent: Object3D, geo: BufferGeometry, m: ShaderMaterial, ink?: number): Mesh;
  /** Sets the hover glow on every material under `root`. */
  highlight(root: Object3D, on: number): void;
  /** Disposes and forgets the geometries of every mesh under `root` (parts that were replaced). */
  release(root: Object3D): void;
  dispose(): void;
}

export function createKit(): Kit {
  const shared: CabinShared = {
    uAmb: { value: new Color(0.3, 0.22, 0.2) },
    uLamp: { value: new Vector3(0.45, 0.72, -0.25) },
    uLampCol: { value: new Color(1, 0.68, 0.34) },
    uDayCol: { value: new Color() },
    uTime: G.uTime,
    uAlpha: { value: 0 },
    uPool: { value: new Vector4(-0.3, -1.1, 0.7, 0.8) },
    uRain: G.uRain,
    uWet: G.uWet,
  };
  const mats: ShaderMaterial[] = [],
    geos = new Set<BufferGeometry>(),
    inks = new Map<number, ShaderMaterial>();
  const pl = (v: readonly [number, number, number], w: number): Vector4 => new Vector4(v[0], v[1], v[2], w);
  const ink = (w: number): ShaderMaterial => {
    let m = inks.get(w);
    if (!m) {
      m = new ShaderMaterial({
        uniforms: { uWidth: { value: w }, uAlpha: shared.uAlpha },
        vertexShader: CABIN_INK_V,
        fragmentShader: CABIN_INK_F,
        side: BackSide,
      });
      inks.set(w, m);
      mats.push(m);
    }
    return m;
  };
  return {
    shared,
    mat(color, o = {}) {
      const m = new ShaderMaterial({
        defines: { ...(o.map ? { USE_MAP: '' } : {}), ...(o.vertexColors ? { VCOL: '' } : {}) },
        uniforms: {
          uAmb: shared.uAmb,
          uLamp: shared.uLamp,
          uLampCol: shared.uLampCol,
          uDayCol: shared.uDayCol,
          uTime: shared.uTime,
          uAlpha: shared.uAlpha,
          uPool: shared.uPool,
          uColor: { value: new Color(color) },
          uEmissive: { value: new Color(o.emissive ?? 0) },
          uHi: { value: 0 },
          uMap: { value: o.map ?? null },
          uPlA: { value: o.planks ? pl(o.planks.across, o.planks.width) : new Vector4() },
          uPlB: { value: o.planks ? pl(o.planks.along, o.planks.length) : new Vector4() },
        },
        vertexShader: CABIN_V,
        fragmentShader: CABIN_F,
        side: DoubleSide,
        vertexColors: !!o.vertexColors,
      });
      mats.push(m);
      return m;
    },
    glass(tint, base, rain = true) {
      const m = new ShaderMaterial({
        defines: rain ? {} : { NO_RAIN: '' },
        uniforms: {
          uRain: shared.uRain,
          uWet: shared.uWet,
          uTime: shared.uTime,
          uAlpha: shared.uAlpha,
          uHi: { value: 0 },
          uBase: { value: base },
          uTint: { value: new Color(tint) },
        },
        vertexShader: CABIN_V,
        fragmentShader: CABIN_GLASS_F,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
      });
      mats.push(m);
      return m;
    },
    fish() {
      const mat = this.mat(0xffffff);
      mat.defines['FISH'] = '';
      mat.vertexColors = true;
      mat.uniforms['uNight'] = G.uStars;
      const ink = new ShaderMaterial({
        defines: { FISH: '' },
        uniforms: { uWidth: { value: 0.02 }, uAlpha: shared.uAlpha, uTime: shared.uTime },
        vertexShader: CABIN_INK_V,
        fragmentShader: CABIN_INK_F,
        side: BackSide,
      });
      mats.push(ink);
      return { mat, ink };
    },
    glow() {
      const m = new ShaderMaterial({
        uniforms: { uGlow: { value: 1 }, uAlpha: shared.uAlpha },
        vertexShader: CABIN_V,
        fragmentShader: CABIN_GLOW_F,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      });
      mats.push(m);
      return m;
    },
    part(parent, src, m, w = 0.008) {
      const geo = flat(src); // flat shading, like every other low-poly thing here
      if (geo !== src) src.dispose();
      geos.add(geo);
      const mesh = new Mesh(geo, m);
      parent.add(mesh);
      if (w > 0) {
        let og = geo.clone();
        og.deleteAttribute('uv');
        og.deleteAttribute('normal');
        og.deleteAttribute('color'); // a colour seam would keep the hull's welded vertices apart
        og = mergeVertices(og, 1e-3);
        og.computeVertexNormals();
        geos.add(og);
        const o = new Mesh(og, ink(w));
        o.raycast = () => {};
        mesh.add(o);
      }
      return mesh;
    },
    highlight(root, on) {
      root.traverse((o) => {
        const m = o instanceof Mesh ? o.material : null;
        if (m instanceof ShaderMaterial && m.uniforms['uHi']) m.uniforms['uHi'].value = on;
      });
    },
    release(root) {
      root.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        const g = o.geometry as BufferGeometry;
        g.dispose();
        geos.delete(g);
      });
    },
    dispose() {
      for (const m of mats) m.dispose();
      for (const g of geos) g.dispose();
    },
  };
}
