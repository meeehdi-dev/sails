import {
  AnimationMixer,
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  DoubleSide,
  FloatType,
  FrontSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix3,
  Matrix4,
  Mesh,
  Object3D,
  RedFormat,
  ShaderMaterial,
  SkinnedMesh,
  Vector3,
  type AnimationClip,
  type Material,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { outlineMat, toonMat, type FlapFx, type WiggleFx } from './toon.ts';

export interface LoadedModel {
  /** Template scene (never added to the world; instantiate() clones it). */
  scene: Object3D;
  animations: AnimationClip[];
  /** Bounds of the template in its own root space. */
  bbox: Box3;
  url: string;
}

/** FLAP/WIGGLE parameters; anything omitted is derived from each mesh's geometry bounds (x span / z length). Lengths in geometry units. */
export interface FlapOpts {
  freq?: number;
  amp?: number;
  halfSpan?: number;
  phase?: number;
}
export interface WiggleOpts {
  freq?: number;
  amp?: number;
  k?: number;
  halfLen?: number;
  zCenter?: number;
  phase?: number;
}
export interface ModelOpts {
  /** Outline width in geometry units; omitted/0 = no outline. */
  outline?: number | undefined;
  flap?: FlapOpts | undefined;
  wiggle?: WiggleOpts | undefined;
  /** Base color override (replaces the glTF material color and ignores vertex colors). */
  color?: number;
  /** Meshes under a node whose name starts with this are rendered double-sided and get no outline (flat sheets such as sails: SailMain, SailJib). */
  sheet?: string;
  /** Render every mesh double-sided (boats whose sails are part of the hull mesh). */
  doubleSided?: boolean;
  /**
   * Per-instance morph animation: the clip's `.morphTargetInfluences` track is sampled per instance into one shared
   * morph texture (both toon and outline). For such sets, `set(i, m, phase)`'s `phase` is the animation fraction
   * (0..1, wrapped), not the FLAP/WIGGLE phase. Meshes need relative morph targets.
   */
  morphClip?: AnimationClip;
}

export interface Instance {
  root: Object3D;
  mixer?: AnimationMixer | undefined;
  /** Play a clip by name (default: the first one). */
  play(clipName?: string): void;
}

export interface InstancedSet {
  root: Group;
  count: number;
  /** Set instance i's transform (and, with FLAP/WIGGLE, its phase). Call commit() after a batch. */
  set(i: number, m: Matrix4, phase?: number): void;
  commit(): void;
  dispose(): void;
}

const loader = new GLTFLoader();
const cache = new Map<string, Promise<LoadedModel>>();
const toonCache = new Map<string, ShaderMaterial>();
const outCache = new Map<string, ShaderMaterial>();
const outGeoCache = new WeakMap<BufferGeometry, BufferGeometry>();

export function loadModel(url: string): Promise<LoadedModel> {
  let p = cache.get(url);
  if (!p) {
    p = loader.loadAsync(url).then((g) => {
      g.scene.updateMatrixWorld(true);
      return { scene: g.scene, animations: g.animations, bbox: new Box3().setFromObject(g.scene), url };
    });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

/** Same vertex count/order as `src` (so skin weights and morph targets stay valid), with normals averaged over coincident positions. */
function smoothedOutline(src: BufferGeometry): BufferGeometry {
  const g = new BufferGeometry();
  for (const k of Object.keys(src.attributes))
    if (k !== 'normal' && k !== 'uv' && k !== 'uv1' && k !== 'color') g.setAttribute(k, src.attributes[k]!);
  if (src.index) g.setIndex(src.index);
  if (src.morphAttributes['position']) g.morphAttributes['position'] = src.morphAttributes['position'];
  g.morphTargetsRelative = src.morphTargetsRelative;
  const pos = src.getAttribute('position');
  let nor = src.getAttribute('normal');
  if (!nor) {
    const t = src.clone();
    t.computeVertexNormals();
    nor = t.getAttribute('normal');
  }
  const key = new Array<string>(pos.count);
  for (let i = 0; i < pos.count; i++)
    key[i] = `${Math.round(pos.getX(i) * 1e3)},${Math.round(pos.getY(i) * 1e3)},${Math.round(pos.getZ(i) * 1e3)}`;
  const acc = new Map<string, Vector3>();
  for (let i = 0; i < pos.count; i++) {
    const v = acc.get(key[i]!) ?? acc.set(key[i]!, new Vector3()).get(key[i]!)!;
    v.x += nor.getX(i);
    v.y += nor.getY(i);
    v.z += nor.getZ(i);
  }
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++)
    acc
      .get(key[i]!)!
      .clone()
      .normalize()
      .toArray(out, i * 3);
  g.setAttribute('normal', new BufferAttribute(out, 3));
  return g;
}

function outlineGeo(src: BufferGeometry): BufferGeometry {
  let g = outGeoCache.get(src);
  if (!g) outGeoCache.set(src, (g = smoothedOutline(src)));
  return g;
}

/** Resolve flap/wiggle values from the options and the mesh's geometry bounds. */
function resolveFx(geo: BufferGeometry, o: ModelOpts): { flap?: FlapFx | undefined; wiggle?: WiggleFx | undefined } {
  if (!o.flap && !o.wiggle) return {};
  geo.computeBoundingBox();
  const b = geo.boundingBox!;
  const flap = o.flap && {
    freq: o.flap.freq ?? 7,
    amp: o.flap.amp ?? 0.35,
    phase: o.flap.phase ?? 0,
    halfSpan: o.flap.halfSpan ?? Math.max(Math.abs(b.min.x), Math.abs(b.max.x), 1e-3),
  };
  const w = o.wiggle;
  const wiggle = w && {
    freq: w.freq ?? 5,
    amp: w.amp ?? 0.12,
    k: w.k ?? 2 / Math.max((b.max.z - b.min.z) * 0.5, 1e-3),
    phase: w.phase ?? 0,
    halfLen: w.halfLen ?? Math.max((b.max.z - b.min.z) * 0.5, 1e-3),
    zCenter: w.zCenter ?? (b.min.z + b.max.z) * 0.5,
  };
  return { flap, wiggle };
}

function srcColor(mesh: Mesh): number {
  const m = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as
    | (Material & { color?: Color })
    | undefined;
  return m?.color ? m.color.getHex() : 0xffffff;
}

function underNode(mesh: Object3D, name: string): boolean {
  for (let p: Object3D | null = mesh; p; p = p.parent) if (p.name.startsWith(name)) return true;
  return false;
}

function toonFor(
  mesh: Mesh,
  o: ModelOpts,
  fx: { flap?: FlapFx | undefined; wiggle?: WiggleFx | undefined },
): ShaderMaterial {
  const vc = o.color === undefined && mesh.geometry.hasAttribute('color');
  const color = o.color ?? srcColor(mesh);
  const side = o.doubleSided || (o.sheet && underNode(mesh, o.sheet)) ? DoubleSide : FrontSide;
  const key = `${color}|${vc}|${side}|${JSON.stringify(fx)}`;
  let m = toonCache.get(key);
  if (!m) toonCache.set(key, (m = toonMat(color, { vertexColors: vc, side, ...fx })));
  return m;
}

function outlineFor(
  width: number,
  toon: ShaderMaterial,
  fx: { flap?: FlapFx | undefined; wiggle?: WiggleFx | undefined },
): ShaderMaterial {
  const key = `${width}|${JSON.stringify(fx)}`;
  let m = outCache.get(key);
  if (!m) outCache.set(key, (m = outlineMat(width, toon.uniforms['uFogMul']!, fx.flap, fx.wiggle)));
  return m;
}

/** Clone with every material swapped for the toon material and an inverted-hull outline attached to each mesh. */
export function instantiate(model: LoadedModel, opts: ModelOpts = {}): Instance {
  const root = cloneSkinned(model.scene);
  const meshes: Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof Mesh) meshes.push(o);
  });
  for (const mesh of meshes) {
    const fx = resolveFx(mesh.geometry, opts);
    const toon = toonFor(mesh, opts, fx);
    mesh.material = toon;
    mesh.castShadow = mesh.receiveShadow = false;
    const animated = mesh instanceof SkinnedMesh || mesh.morphTargetInfluences !== undefined;
    if (animated) mesh.frustumCulled = false; // bounds come from the bind pose / base shape
    if (!opts.outline || (opts.sheet && underNode(mesh, opts.sheet))) continue;
    const om = outlineFor(opts.outline, toon, fx);
    const geo = outlineGeo(mesh.geometry);
    let outline: Mesh;
    if (mesh instanceof SkinnedMesh) {
      const s = new SkinnedMesh(geo, om);
      s.bindMode = mesh.bindMode;
      s.bind(mesh.skeleton, mesh.bindMatrix); // the SAME skeleton: the hull follows the animated bones
      outline = s;
    } else outline = new Mesh(geo, om);
    if (mesh.morphTargetInfluences) {
      outline.morphTargetInfluences = mesh.morphTargetInfluences; // shared: animating one animates both
      outline.morphTargetDictionary = mesh.morphTargetDictionary;
    }
    outline.frustumCulled = false;
    mesh.add(outline);
  }
  let mixer: AnimationMixer | undefined;
  if (model.animations.length) mixer = new AnimationMixer(root);
  return {
    root,
    mixer,
    play(name) {
      if (!mixer) return;
      const clip = name ? model.animations.find((c) => c.name === name) : model.animations[0];
      if (clip) mixer.clipAction(clip).reset().play();
    },
  };
}

/** Stop animation and free per-instance GPU data (bone textures). Geometry/materials are shared and survive. */
export function disposeInstance(inst: Instance): void {
  inst.mixer?.stopAllAction();
  inst.mixer?.uncacheRoot(inst.root);
  inst.root.traverse((o) => {
    if (o instanceof SkinnedMesh) o.skeleton.dispose();
  });
  inst.root.removeFromParent();
}

const _m = new Matrix4();
const _lin = new Matrix4();
const _nm = new Matrix3();

/** One InstancedMesh (+ instanced outline) per mesh of a static model; template node transforms are baked in. */
export function createInstanced(model: LoadedModel, count: number, opts: ModelOpts = {}): InstancedSet {
  const root = new Group();
  const owned: BufferGeometry[] = [];
  const ims: InstancedMesh[] = [];
  const phase = new Float32Array(count);
  const phaseAttr = new InstancedBufferAttribute(phase, 1);
  const sources: Mesh[] = [];
  model.scene.traverse((o) => {
    if (o instanceof Mesh && !(o instanceof SkinnedMesh)) sources.push(o);
  });
  const track = opts.morphClip?.tracks.find((t) => t.name.endsWith('.morphTargetInfluences'));
  if (opts.morphClip && !track)
    throw new Error(`morphClip '${opts.morphClip.name}' has no morphTargetInfluences track`);
  const keys = track ? track.times.length : 0;
  const stride = track ? track.getValueSize() + 1 : 0; // base influence + one per target
  const morphTex = track
    ? new DataTexture(new Float32Array(stride * count), stride, count, RedFormat, FloatType)
    : undefined;
  const morphData = morphTex?.image.data as Float32Array | undefined;
  const fxOn = !!(opts.flap || opts.wiggle);
  for (const src of sources) {
    const geo = src.geometry.clone().applyMatrix4(_m.copy(src.matrixWorld));
    if (opts.morphClip) {
      // applyMatrix4 skips morph attributes. Deltas are relative: linear part only, normal matrix for normals.
      _lin.copy(src.matrixWorld).setPosition(0, 0, 0);
      _nm.getNormalMatrix(src.matrixWorld);
      for (const a of geo.morphAttributes['position'] ?? []) a.applyMatrix4(_lin);
      for (const a of geo.morphAttributes['normal'] ?? []) a.applyNormalMatrix(_nm);
    }
    owned.push(geo);
    const fx = resolveFx(geo, opts);
    const toon = toonFor(src, opts, fx);
    const im = new InstancedMesh(geo, toon, count);
    if (morphTex) im.morphTexture = morphTex;
    ims.push(im);
    if (fxOn) geo.setAttribute('aPhase', phaseAttr);
    if (opts.outline) {
      const og = smoothedOutline(geo);
      if (fxOn) og.setAttribute('aPhase', phaseAttr);
      owned.push(og);
      const om = new InstancedMesh(og, outlineFor(opts.outline, toon, fx), count);
      om.instanceMatrix = im.instanceMatrix; // one matrix buffer for both
      if (morphTex) om.morphTexture = morphTex;
      ims.push(om);
    }
  }
  for (const im of ims) {
    im.frustumCulled = false;
    root.add(im);
  }
  return {
    root,
    count,
    set(i, m, ph = 0) {
      for (const im of ims) im.setMatrixAt(i, m); // outline shares the buffer: second write is identical
      phase[i] = ph;
      if (track && morphData) {
        // Phase is a CYCLE over the clip's keys (last key blends into the first), sampled with a Catmull-Rom spline
        // instead of the clip's linear interpolation: no flipbook stalls at keys, no pop at the wrap.
        const vs = stride - 1,
          vals = track.values,
          u = (ph - Math.floor(ph)) * keys,
          n = Math.min(keys - 1, Math.floor(u)),
          t = u - n,
          t2 = t * t,
          t3 = t2 * t,
          a = ((n + keys - 1) % keys) * vs,
          b = n * vs,
          c = ((n + 1) % keys) * vs,
          d = ((n + 2) % keys) * vs,
          wa = 0.5 * (-t3 + 2 * t2 - t),
          wb = 0.5 * (3 * t3 - 5 * t2 + 2),
          wc = 0.5 * (-3 * t3 + 4 * t2 + t),
          wd = 0.5 * (t3 - t2),
          o = i * stride;
        morphData[o] = 1; // relative targets: base influence stays 1
        for (let k = 0; k < vs; k++)
          morphData[o + 1 + k] = wa * vals[a + k]! + wb * vals[b + k]! + wc * vals[c + k]! + wd * vals[d + k]!;
      }
    },
    commit() {
      for (const im of ims) im.instanceMatrix.needsUpdate = true;
      phaseAttr.needsUpdate = true;
      if (morphTex) morphTex.needsUpdate = true;
    },
    dispose() {
      root.removeFromParent();
      for (const im of ims) im.dispose();
      for (const g of owned) g.dispose();
      morphTex?.dispose();
    },
  };
}
