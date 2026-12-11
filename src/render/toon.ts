import { BackSide, BufferGeometry, Color, DoubleSide, FrontSide, Mesh, ShaderMaterial, type Object3D, type Side } from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { OUT_F, OUT_V, TOON_F, TOON_V } from '../shaders/index.ts';
import { G } from '../uniforms.ts';

export interface ToonOptions {
  emissive?: number;
  side?: Side;
  sail?: number;
  fogMul?: number;
  caus?: number;
}

export function toonMat(color: number, { emissive = 0, side = FrontSide, sail = 0, fogMul = 1, caus = 0 }: ToonOptions = {}): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      ...G, uColor: { value: new Color(color) }, uEmissive: { value: new Color(emissive) },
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
