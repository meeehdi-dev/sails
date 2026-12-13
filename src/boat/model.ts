import {
  AlwaysStencilFunc,
  BackSide,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  ReplaceStencilOp,
  PointLight,
  Raycaster,
  ShaderMaterial,
  Vector3,
  type Object3D,
  type Scene,
} from 'three';
import { catalog } from '../assets/catalog.ts';
import { disposeInstance, instantiate, loadModel, type Instance } from '../render/models.ts';
import { addOutlined, markShadow, toonMat } from '../render/toon.ts';
import { G } from '../uniforms.ts';
import { convexHull, insetConvex, type P2 } from './mask.ts';
import { DEFAULT_BOAT, boatEntry, isBoatId, type BoatEntry } from './catalog.ts';
import type { BoatState } from './physics.ts';

const DARK = 0x6b4a2f;

/** Layer of the water masks: the main pass enables it, the under pass doesn't (see render/renderer.ts). */
export const MASK_LAYER = 1;
/** Draw order of the masks: after the opaque scene (depth-tested against the hull), before the ocean (see ocean.ts). */
export const MASK_ORDER = 1,
  OCEAN_ORDER = 2;
const maskMat = new MeshBasicMaterial({
  colorWrite: false,
  depthWrite: false,
  depthTest: true,
  side: DoubleSide,
  stencilWrite: true,
  stencilRef: 1,
  stencilFunc: AlwaysStencilFunc,
  stencilZPass: ReplaceStencilOp,
});

/** Flat cap (boat space) over the hull interior at `y`, shrunk by `inset`; it stencils the ocean out of the hull. */
function maskGeometry(pts: readonly P2[], y: number, inset = 0.04): BufferGeometry {
  const poly = insetConvex(convexHull(pts), inset),
    pos: number[] = [],
    idx: number[] = [];
  for (const [x, z] of poly) pos.push(x, y, z);
  for (let i = 1; i < poly.length - 1; i++) idx.push(0, i, i + 1);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

/** A mask mesh over `g` (not owned by it: shared geometry is fine). */
function addWaterMask(holder: Group, g: BufferGeometry): Mesh {
  const m = new Mesh(g, maskMat);
  m.layers.set(MASK_LAYER);
  m.renderOrder = MASK_ORDER;
  m.frustumCulled = false;
  holder.add(m);
  return m;
}

export interface BoatModel {
  /** Receives the physics transform; the current boat lives inside it. */
  group: Group;
  /** Update the lamp flicker, bulb glow and the lamp uniforms. */
  updateLamp(on: boolean, t: number, fade: number): void;
  /** Apply physics state to the transform and sail; (ox, oz) is the floating origin (position is local = world - origin). */
  apply(s: BoatState, ox: number, oz: number): void;
  /** Swap the boat. Keeps the current one until the new one is loaded; a failed load falls back to the default boat. */
  setBoat(id: string): Promise<void>;
}

export interface Lantern {
  light: PointLight;
  /** Holds every lantern part (so it can be disposed apart from a shared model). */
  root: Group;
  update(on: boolean, t: number, fade: number): void;
}

/** Height of the bulb above the post foot. */
const LAMP_H = 1.3;

/** Lantern on a post from `footY` (the deck) up to `anchor` (the bulb). Parts are added to a new group under `parent`. */
export function addLantern(parent: Object3D, anchor: Vector3, footY = 0.41): Lantern {
  const { x, y, z } = anchor;
  const group = new Group();
  parent.add(group);
  const bottom = footY - 0.06,
    top = y - 0.15; // the foot sinks a little into the deck
  addOutlined(
    group,
    new CylinderGeometry(0.04, 0.05, top - bottom, 5).translate(x, (bottom + top) / 2, z),
    toonMat(DARK),
    0.03,
  );
  const bulbMat = toonMat(0xffc060, { emissive: 0xffa040 });
  const bulb = addOutlined(group, new IcosahedronGeometry(0.17, 1).translate(x, y, z), bulbMat, 0.04);
  addOutlined(group, new ConeGeometry(0.22, 0.2, 6).translate(x, y + 0.25, z), toonMat(0x2a2a33), 0.03);
  const light = new PointLight(0xffa040, 1, 25);
  bulb.add(light);
  light.position.set(x, y, z);
  return {
    light,
    root: group,
    update(on, t, fade) {
      // Gentle flicker; feeds both the PointLight and the shader uniforms.
      light.intensity = on ? 1.1 * (1 + 0.04 * Math.sin(t * 11) + 0.03 * Math.sin(t * 17.3)) : 0;
      // The pool fades in daylight so it only reads at dusk/night.
      G.uLampCol.value.copy(light.color).multiplyScalar(light.intensity * fade);
      light.getWorldPosition(G.uLampPos.value);
      bulbMat.uniforms['uEmissive']!.value.setRGB(1, 0.63, 0.25).multiplyScalar(on ? 1 : 0.1);
    },
  };
}

/** Dispose geometries/materials owned by a subtree built from primitives (never use on cached GLB data). */
function disposeTree(root: Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    o.geometry.dispose();
    (o.material as ShaderMaterial).dispose();
  });
  root.removeFromParent();
}

interface Current {
  holder: Group;
  mask: Mesh;
  lantern: Lantern;
  inst: Instance;
  flutter?: Object3D | undefined;
  /** Mast axis (x, z) in the Sail node's space: the flutter yaws about it, so the head and luff stay on the mast. */
  pivot?: readonly [number, number] | undefined;
}

/** The sail sheet is never a deck: rays for the lamp skip it. */
const underSail = (o: Object3D): boolean => {
  for (let p: Object3D | null = o; p; p = p.parent) if (p.name === 'Sail') return true;
  return false;
};

/** What a boat's geometry says about its deck: the hull mask, the lamp post and the deck height under any (x, z). */
interface Probe {
  gun: number;
  maskGeo: BufferGeometry;
  deckAt(x: number, z: number): number;
}

/** Measures a boat instance already under `holder`; the mask geometry is built fresh (the caller owns or caches it). */
function probe(e: BoatEntry, inst: Instance, holder: Group): Probe {
  inst.root.position.y = e.y ?? 0;
  holder.add(inst.root);
  // water mask: every vertex under the gunwale (the sail/mast/bowsprit above it are ignored), projected to the boat's XZ plane
  holder.updateMatrixWorld(true);
  const gun = (e.gunwale ?? 0.4) + (e.y ?? 0),
    v = new Vector3(),
    pts: P2[] = [];
  inst.root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const p = o.geometry.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      if (v.y <= gun) pts.push([v.x, v.z]);
    }
  });
  // the deck top under (x, z): a ray from just above the gunwale down onto the boat (outlines skipped)
  const solids: Mesh[] = [];
  inst.root.traverse((o) => {
    if (o instanceof Mesh && (o.material as ShaderMaterial).side !== BackSide && !underSail(o)) solids.push(o);
  });
  const ray = new Raycaster(new Vector3(0, gun + 1, 0), new Vector3(0, -1, 0));
  return {
    gun,
    maskGeo: maskGeometry(pts, gun),
    deckAt(x, z) {
      ray.ray.origin.set(x, gun + 1, z);
      return ray.intersectObjects(solids, false)[0]?.point.y ?? gun;
    },
  };
}

/** Mast axis of a sail node: the mean (x, z) of its highest vertices (the head sits on the mast top). */
function mastAxis(sail: Object3D): [number, number] {
  const pts: Vector3[] = [];
  let top = -Infinity;
  sail.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const p = o.geometry.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const v = new Vector3().fromBufferAttribute(p, i);
      pts.push(v);
      top = Math.max(top, v.y);
    }
  });
  let x = 0,
    z = 0,
    n = 0;
  for (const v of pts)
    if (v.y > top - 0.15) {
      x += v.x;
      z += v.z;
      n++;
    }
  return n ? [x / n, z / n] : [0, 0];
}

function buildGlb(e: BoatEntry, inst: Instance): Current {
  const holder = new Group();
  const pr = probe(e, inst, holder),
    deckAt = (x: number, z: number): number => pr.deckAt(x, z);
  const mask = addWaterMask(holder, pr.maskGeo);
  const flutter = e.sail ? (inst.root.getObjectByName('Sail') ?? undefined) : undefined;
  const [lx, lz] = e.lamp ?? [-0.4, 1.9],
    footY = deckAt(lx, lz);
  const pivot = flutter ? mastAxis(flutter) : undefined;
  markShadow(holder, true);
  const lantern = addLantern(holder, new Vector3(lx, footY + LAMP_H, lz), footY);
  markShadow(lantern.root);
  return { holder, mask, inst, flutter, pivot, lantern };
}

// ---- Remote boats: clones that share geometry and materials; a bulb that glows, no light ----

/** Per boat id, measured once on the first clone: the shared mask geometry and the lamp spot. */
interface Shape {
  maskGeo: BufferGeometry;
  lamp: Vector3;
  foot: number;
}
const shapes = new Map<string, Shape>();
const bulbOn = toonMat(0xffc060, { emissive: 0xffa040 }),
  bulbOff = toonMat(0xffc060, { emissive: 0x1a1008 });
const postMat = toonMat(DARK),
  capMat = toonMat(0x2a2a33);
let lampGeo: { bulb: BufferGeometry; cap: BufferGeometry } | null = null;

export interface RemoteBoat {
  /** Place it: position and rotation belong to the caller. */
  group: Group;
  setLamp(on: boolean): void;
  /** Frees per-instance data; geometry and materials are shared and stay. */
  dispose(): void;
}

/** A clone of boat `id` for another player; null when its model fails to load (the default boat is tried first). */
export async function createRemoteBoat(id: string): Promise<RemoteBoat | null> {
  const e = boatEntry(isBoatId(id) ? id : DEFAULT_BOAT),
    key = catalog.models[e.model];
  if (!key) return null;
  let inst: Instance;
  try {
    inst = instantiate(await loadModel(key.url), { outline: e.outline, sheet: 'Sail', doubleSided: true });
  } catch {
    return e.id === DEFAULT_BOAT ? null : createRemoteBoat(DEFAULT_BOAT);
  }
  const group = new Group(),
    holder = new Group();
  group.add(holder);
  let shape = shapes.get(e.id);
  if (!shape) {
    const p = probe(e, inst, holder), // measured once per boat type; later clones only need the root placed
      [lx, lz] = e.lamp ?? [-0.4, 1.9],
      foot = p.deckAt(lx, lz);
    shapes.set(e.id, (shape = { maskGeo: p.maskGeo, lamp: new Vector3(lx, foot + LAMP_H, lz), foot }));
  } else {
    inst.root.position.y = e.y ?? 0;
    holder.add(inst.root);
  }
  addWaterMask(holder, shape.maskGeo);
  const { lamp, foot } = shape;
  lampGeo ??= { bulb: new IcosahedronGeometry(0.17, 1), cap: new ConeGeometry(0.22, 0.2, 6) };
  const post = new Mesh(new CylinderGeometry(0.04, 0.05, lamp.y - 0.15 - (foot - 0.06), 5), postMat);
  post.position.set(lamp.x, (foot - 0.06 + lamp.y - 0.15) / 2, lamp.z);
  const bulb = new Mesh(lampGeo.bulb, bulbOff),
    cap = new Mesh(lampGeo.cap, capMat);
  bulb.position.copy(lamp);
  cap.position.set(lamp.x, lamp.y + 0.25, lamp.z);
  holder.add(post, bulb, cap);
  markShadow(holder);
  return {
    group,
    setLamp(on) {
      bulb.material = on ? bulbOn : bulbOff;
    },
    dispose() {
      post.geometry.dispose();
      disposeInstance(inst);
      group.removeFromParent();
    },
  };
}

/** Boat, local forward = -Z. Empty until the first setBoat load finishes. */
export function createBoat(scene: Scene): BoatModel {
  const group = new Group();
  scene.add(group);
  let cur: Current | null = null;
  let id = '',
    wanted = '';
  let flutterPh = 0,
    lastT = 0; // integrated phase: sin(t * w(speed)) would jump by t*dw whenever the speed changes

  function swap(next: Current, nextId: string): void {
    const old = cur;
    cur = next;
    id = nextId;
    group.add(next.holder);
    if (!old) return;
    old.mask.geometry.dispose(); // (the shared mask material stays)
    disposeInstance(old.inst);
    disposeTree(old.lantern.root); // GLB geometry/materials are cached: keep them
    old.holder.removeFromParent();
  }

  return {
    group,
    updateLamp: (on, t, fade) => cur?.lantern.update(on, t, fade),
    apply(s, ox, oz) {
      group.position.set(s.x - ox, s.heave + 0.1, s.z - oz);
      group.rotation.set(s.pitch, s.yaw, s.roll, 'YXZ');
      group.updateMatrixWorld(true);
      if (cur?.flutter) {
        const a = 0.015 + 0.04 * Math.abs(s.belly);
        flutterPh += Math.min(Math.max(s.t - lastT, 0), 0.1) * (2 + s.speed * 0.3);
        // yaw about the mast axis (not the boat origin) and no roll: a roll lifts the head off the mast top
        const th = a * Math.sin(flutterPh) * 1.5,
          // assumes the flutter node's own x/z is 0 before the pivot shift (it is set absolutely below)
          [px, pz] = cur.pivot ?? [0, 0],
          c = Math.cos(th),
          sn = Math.sin(th);
        cur.flutter.rotation.y = th;
        cur.flutter.position.set(px - (c * px + sn * pz), cur.flutter.position.y, pz - (-sn * px + c * pz));
      }
      lastT = s.t;
    },
    async setBoat(next) {
      wanted = isBoatId(next) ? next : DEFAULT_BOAT;
      if (wanted === id) return;
      const e = boatEntry(wanted),
        key = catalog.models[e.model];
      let inst: Instance;
      try {
        if (!key) throw new Error(`no asset "${e.model}"`);
        inst = instantiate(await loadModel(key.url), { outline: e.outline, sheet: 'Sail', doubleSided: true });
      } catch (err) {
        console.warn(`boat "${e.id}" failed to load`, err);
        if (wanted === e.id && e.id !== DEFAULT_BOAT) await this.setBoat(DEFAULT_BOAT);
        return;
      }
      if (wanted !== e.id || id === e.id) {
        disposeInstance(inst);
        return;
      } // superseded, or a duplicate request already swapped
      swap(buildGlb(e, inst), e.id);
    },
  };
}
