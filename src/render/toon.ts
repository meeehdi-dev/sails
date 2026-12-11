import { BackSide, BufferGeometry, Color, DoubleSide, FrontSide, Mesh, ShaderMaterial, Vector2, Vector4, type Object3D, type Side } from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { OUT_F, OUT_V, TOON_F, TOON_V } from '../shaders/index.ts';
import { G } from '../uniforms.ts';

/** Bird wing flap (static meshes): wings span x, tips move up/down. Lengths in model units. */
export interface FlapFx { freq: number; amp: number; halfSpan: number; phase: number }
/** Tail/body sway along z (tail at +z): x offset grows toward +z. */
export interface WiggleFx { freq: number; amp: number; k: number; halfLen: number; zCenter: number; phase: number }

/** Layer of the shadow casters (the shadow pass renders only this layer; casters also stay on layer 0). */
export const SHADOW_LAYER = 2;

/** Layer of the lamp (point light) shadow casters: the boat (minus the lantern), and scenery near it (palms, rocks, dock, gulls, hills); the cube's far plane culls the rest. */
export const LAMP_LAYER = 3;

/** Make every toon mesh under `root` (not its outlines or masks) cast shadows; `lamp` also makes them cast into the lamp's cube shadow. */
export function markShadow(root: Object3D, lamp = false): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh && o.material instanceof ShaderMaterial && o.material.vertexShader === TOON_V)) return;
    o.layers.enable(SHADOW_LAYER);
    if (lamp) o.layers.enable(LAMP_LAYER);
  });
}

export interface ToonOptions {
  vertexColors?: boolean;
  flap?: FlapFx;
  wiggle?: WiggleFx;
  emissive?: number;
  side?: Side;
  sail?: number;
  fogMul?: number;
  caus?: number;
}

/** Defines + uniforms for the optional FLAP / WIGGLE vertex effects (shared by toon and outline materials). */
export function fxParts(flap?: FlapFx, wiggle?: WiggleFx): { defines: Record<string, string>; uniforms: Record<string, { value: Vector4 | Vector2 }> } {
  const defines: Record<string, string> = {}, uniforms: Record<string, { value: Vector4 | Vector2 }> = {};
  if (flap) {
    defines['FLAP'] = '';
    uniforms['uFlap'] = { value: new Vector4(flap.freq, flap.amp, flap.halfSpan, flap.phase) };
  }
  if (wiggle) {
    defines['WIGGLE'] = '';
    uniforms['uWig'] = { value: new Vector4(wiggle.freq, wiggle.amp, wiggle.k, wiggle.halfLen) };
    uniforms['uWigB'] = { value: new Vector2(wiggle.zCenter, wiggle.phase) };
  }
  return { defines, uniforms };
}

export function toonMat(color: number, { emissive = 0, side = FrontSide, sail = 0, fogMul = 1, caus = 0, vertexColors = false, flap, wiggle }: ToonOptions = {}): ShaderMaterial {
  const fx = fxParts(flap, wiggle);
  return new ShaderMaterial({
    defines: fx.defines, vertexColors,
    uniforms: {
      ...G, ...fx.uniforms, uColor: { value: new Color(color) }, uEmissive: { value: new Color(emissive) },
      uSail: { value: sail }, uFogMul: { value: fogMul }, uCaus: { value: caus },
    },
    vertexShader: TOON_V, fragmentShader: TOON_F, side,
  });
}

/** Non-indexed copy with per-face normals (flat shading). */
export function flat(geo: BufferGeometry): BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.computeVertexNormals();
  return g;
}

/** Inverted hull: back-face copy pushed out along welded (smooth) normals, drawn in ink color. */
export function outlineMat(width: number, fogMul: { value: number }, flap?: FlapFx, wiggle?: WiggleFx): ShaderMaterial {
  const fx = fxParts(flap, wiggle);
  return new ShaderMaterial({
    defines: fx.defines,
    uniforms: { ...G, ...fx.uniforms, uWidth: { value: width }, uSail: { value: 0 }, uMode: { value: 0 }, uFogMul: fogMul },
    vertexShader: OUT_V, fragmentShader: OUT_F, side: BackSide,
  });
}

export function addOutlined(parent: Object3D, geo: BufferGeometry, mat: ShaderMaterial, width: number, sail = false): Mesh {
  const mesh = new Mesh(sail ? geo : flat(geo), mat);
  parent.add(mesh);
  let og = mesh.geometry.clone();
  if (!sail) {
    og.deleteAttribute('normal');
    og.deleteAttribute('uv');
    og = mergeVertices(og, 1e-3);
    og.computeVertexNormals();
  }
  const om = new ShaderMaterial({
    uniforms: {
      ...G, uWidth: { value: width }, uSail: { value: sail ? 1 : 0 }, uMode: { value: sail ? 1 : 0 },
      uFogMul: mat.uniforms['uFogMul']!,
    },
    vertexShader: OUT_V, fragmentShader: OUT_F, side: sail ? DoubleSide : BackSide,
    polygonOffset: sail, polygonOffsetFactor: 4, polygonOffsetUnits: 4,
  });
  const outline = new Mesh(og, om);
  outline.frustumCulled = false;
  mesh.add(outline);
  return mesh;
}
