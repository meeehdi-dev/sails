import { Box3, Group, Quaternion, Vector3, type Mesh, type Object3D } from 'three';

/** Per-boat rig data (catalog): the main sail swings about a vertical axis at `mast`. */
export interface RigData {
  /** Largest boom angle (rad). */
  maxTrim: number;
  /** Mast axis (x, z) in boat space. */
  mast: readonly [number, number];
}

/** The sail always keeps this fraction of its height for display, so it never disappears when slow or stopped. */
export const MIN_HOIST = 0.2;
export const hoistScale = (h: number): number => MIN_HOIST + (1 - MIN_HOIST) * Math.min(1, Math.max(0, h));

const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));

/** Luff axis of a jib from its positions (xyz triples): the tack is the lowest of the forward-most (min z) vertices, the head the highest vertex (so furling never pokes above it). */
export function jibAxis(pos: ArrayLike<number>): { tack: [number, number, number]; head: [number, number, number] } {
  let minZ = Infinity;
  for (let i = 0; i < pos.length; i += 3) minZ = Math.min(minZ, pos[i + 2]!);
  const tack: [number, number, number] = [0, Infinity, 0],
    head: [number, number, number] = [0, -Infinity, 0];
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i]!,
      y = pos[i + 1]!,
      z = pos[i + 2]!;
    if (z < minZ + 0.05 && y < tack[1]) {
      tack[0] = x;
      tack[1] = y;
      tack[2] = z;
    }
    if (y > head[1]) {
      head[0] = x;
      head[1] = y;
      head[2] = z;
    }
  }
  return { tack, head };
}

export interface Rig {
  maxTrim: number;
  main: Group;
  /** Main cloth wrapper (scaled along Y about the foot) and the gaff wrapper (follows the head). */
  mainCloth: Group;
  gaff: Group | null;
  foot: number;
  /** Gaff foot height above the main foot: how far the gaff falls when the sail is dropped. */
  gaffDrop: number;
  jib: Group | null;
  jibFurl: Group | null;
  jibQ: Quaternion;
}

const _box = new Box3(),
  _a = new Vector3(),
  _b = new Vector3(),
  _q = new Quaternion(),
  Y = new Vector3(0, 1, 0);

/** Wraps `node` in a fresh group under `pivot` (world transform kept). */
function wrap(pivot: Group, node: Object3D): Group {
  const g = new Group();
  pivot.add(g);
  g.attach(node);
  return g;
}

/**
 * Builds the pivots on a fresh boat instance, before `root` is placed (its matrices must be the model's own).
 * Needs a `SailMain` node; a model without it (an old cached GLB) gets no rig and stays static.
 */
export function attachRig(root: Object3D, d: RigData): Rig | null {
  const main = root.getObjectByName('SailMain');
  if (!main?.parent) return null;
  root.updateMatrixWorld(true);
  _box.setFromObject(main);
  const foot = _box.min.y;
  const pivot = new Group();
  main.parent.add(pivot);
  pivot.position.copy(main.parent.worldToLocal(_a.set(d.mast[0], 0, d.mast[1])));
  pivot.updateMatrixWorld(true);
  const mainCloth = wrap(pivot, main),
    boom = root.getObjectByName('Boom'),
    gaffNode = root.getObjectByName('Gaff');
  if (boom) pivot.attach(boom);
  const gaff = gaffNode ? wrap(pivot, gaffNode) : null;
  const gaffDrop = gaffNode ? _box.setFromObject(gaffNode).min.y - foot : 0;

  let jib: Group | null = null,
    jibFurl: Group | null = null;
  const jibQ = new Quaternion(),
    jibNode = root.getObjectByName('SailJib');
  if (jibNode?.parent) {
    const geo: Mesh[] = [];
    jibNode.traverse((o) => {
      if ('isMesh' in o) geo.push(o as Mesh);
    });
    const mesh = geo[0];
    if (mesh) {
      mesh.updateWorldMatrix(true, false);
      const pos = mesh.geometry.getAttribute('position'),
        w = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++)
        _a.fromBufferAttribute(pos, i)
          .applyMatrix4(mesh.matrixWorld)
          .toArray(w, i * 3);
      const ax = jibAxis(w);
      _a.fromArray(ax.tack);
      _b.fromArray(ax.head).sub(_a).normalize();
      jibQ.setFromUnitVectors(Y, _b);
      jib = new Group();
      jib.position.copy(_a);
      jib.quaternion.copy(jibQ);
      jibNode.parent.add(jib);
      jib.updateMatrixWorld(true);
      jibFurl = wrap(jib, jibNode);
      const jb = root.getObjectByName('JibBoom');
      if (jb) jib.attach(jb); // trims with the jib but doesn't shrink with the furl
    }
  }
  return { maxTrim: d.maxTrim, main: pivot, mainCloth, gaff, foot, gaffDrop, jib, jibFurl, jibQ };
}

/** Boom angle `phi` (rad, + = leeward toward +X) plus `flutter`; `hoist` 0..1. No allocation. */
export function applyRig(r: Rig, phi: number, hoist: number, flutter: number): void {
  const h = hoistScale(hoist);
  r.main.rotation.y = clamp(phi, -r.maxTrim, r.maxTrim) + flutter;
  r.mainCloth.scale.y = h; // the cloth drops onto the boom (the foot stays put)
  r.mainCloth.position.y = r.foot * (1 - h);
  if (r.gaff) r.gaff.position.y = -(1 - h) * r.gaffDrop;
  if (r.jib && r.jibFurl) {
    // roller furl: the cloth rolls up onto the stay (its local Y) and spins a little as it wraps
    r.jib.quaternion
      .copy(r.jibQ)
      .multiply(_q.setFromAxisAngle(Y, clamp(phi, -r.maxTrim, r.maxTrim) * 0.8 * h + flutter));
    r.jibFurl.scale.set(h, 1, h);
    r.jibFurl.rotation.y = (1 - h) * 0.6; // 0.6 * (1 - MIN_HOIST) = 0.48 rad at the floor: stays along the stay
  }
}
