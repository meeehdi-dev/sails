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
import { waveHeight } from '../ocean/waves.ts';
import { createAnchor, TIP, type Anchor } from './anchor.ts';
import { applyRig, attachRig, type Rig } from './rig.ts';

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
  /** Apply physics state to the transform, sail and anchor (dt comes from `s.t`); (ox, oz) is the floating origin (position is local = world - origin). */
  apply(s: BoatState, ox: number, oz: number): boolean;
  /** World position where the anchor last hit the water (valid when `apply` returned true). */
  readonly anchorSplashAt: Vector3;
  /** Id of the boat currently shown ('' until the first load). */
  readonly boatId: string;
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
  anchor: Anchor;
  inst: Instance;
  rig: Rig | null;
}

/** Sails and spars are never a deck: rays for the lamp skip them. */
const underSail = (o: Object3D): boolean => {
  for (let p: Object3D | null = o; p; p = p.parent) {
    const n = p.name;
    if (n.startsWith('Sail') || n === 'Boom' || n === 'Gaff' || n === 'JibBoom') return true;
  }
  return false;
};

/** What a boat's geometry says about its deck: the hull mask, the lamp post and the deck height under any (x, z). */
interface Probe {
  gun: number;
  /** Most forward hull point (boat space), just under the gunwale. */
  bow: Vector3;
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
  let minZ = Infinity;
  for (const p of pts) minZ = Math.min(minZ, p[1]);
  const tip = pts.filter((p) => p[1] < minZ + 0.05),
    bow = new Vector3(tip.reduce((a, p) => a + p[0], 0) / Math.max(tip.length, 1), gun - 0.15, minZ);
  return {
    gun,
    bow,
    maskGeo: maskGeometry(pts, gun),
    deckAt(x, z) {
      ray.ray.origin.set(x, gun + 1, z);
      return ray.intersectObjects(solids, false)[0]?.point.y ?? gun;
    },
  };
}

function buildGlb(e: BoatEntry, inst: Instance): Current {
  const holder = new Group();
  const rig = e.rig ? attachRig(inst.root, e.rig) : null; // before the probe: it measures the model in its own space
  const pr = probe(e, inst, holder),
    deckAt = (x: number, z: number): number => pr.deckAt(x, z);
  const mask = addWaterMask(holder, pr.maskGeo);
  const [lx, lz] = e.lamp ?? [-0.4, 1.9],
    footY = deckAt(lx, lz);
  markShadow(holder, true);
  const lantern = addLantern(holder, new Vector3(lx, footY + LAMP_H, lz), footY);
  markShadow(lantern.root);
  const anchor = createAnchor(holder, pr.bow);
  return { holder, mask, inst, rig, lantern, anchor };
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
  /** The water mask cuts the sea out of the hull: turn it off while the hull is submerged. */
  setMask(on: boolean): void;
  /** Boom angle (rad, + = leeward) and hoist 0..1; no-op for boats without a rig. */
  setRig(phi: number, hoist: number): void;
  /** Frees per-instance data; geometry and materials are shared and stay. */
  dispose(): void;
}

/** instantiate() shares toon materials by colour (and gives none caustics): swap in copies with caustics on, so the hull below the waterline gets them. */
const causMats = new WeakMap<ShaderMaterial, ShaderMaterial>();
function withCaustics(inst: Instance): Instance {
  inst.root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const m = o.material as ShaderMaterial;
    if (m.side === BackSide) return; // outline
    let c = causMats.get(m);
    if (!c) {
      c = new ShaderMaterial({
        defines: m.defines,
        vertexColors: m.vertexColors,
        uniforms: { ...m.uniforms, uCaus: { value: 1 } },
        vertexShader: m.vertexShader,
        fragmentShader: m.fragmentShader,
        side: m.side,
      });
      causMats.set(m, c);
    }
    o.material = c;
  });
  return inst;
}

/** A clone of boat `id` for another player; null when its model fails to load (the default boat is tried first). */
export async function createRemoteBoat(id: string): Promise<RemoteBoat | null> {
  const e = boatEntry(isBoatId(id) ? id : DEFAULT_BOAT),
    key = catalog.models[e.model];
  if (!key) return null;
  let inst: Instance;
  try {
    inst = withCaustics(
      instantiate(await loadModel(key.url), { outline: e.outline, sheet: 'Sail', doubleSided: true }),
    );
  } catch {
    return e.id === DEFAULT_BOAT ? null : createRemoteBoat(DEFAULT_BOAT);
  }
  const group = new Group(),
    holder = new Group(),
    rig = e.rig ? attachRig(inst.root, e.rig) : null;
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
  const mask = addWaterMask(holder, shape.maskGeo);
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
    setMask(on) {
      mask.visible = on;
    },
    setRig(phi, hoist) {
      if (rig) applyRig(rig, phi, hoist, 0);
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

  const tip = new Vector3(),
    splashAt = new Vector3();
  let armed = false, // one splash per drop: set on a new drop or boat swap, cleared by the splash
    wasAnchored = false;

  function swap(next: Current, nextId: string): void {
    const old = cur;
    cur = next;
    id = nextId;
    armed = false;
    wasAnchored = false; // re-arms next frame if the new boat is anchored
    group.add(next.holder);
    if (!old) return;
    old.mask.geometry.dispose(); // (the shared mask material stays)
    disposeInstance(old.inst);
    old.anchor.dispose();
    disposeTree(old.lantern.root); // GLB geometry/materials are cached: keep them
    old.holder.removeFromParent();
  }

  return {
    group,
    anchorSplashAt: splashAt,
    get boatId() {
      return id;
    },
    updateLamp: (on, t, fade) => cur?.lantern.update(on, t, fade),
    apply(s, ox, oz) {
      group.position.set(s.x - ox, s.heave + 0.1, s.z - oz);
      group.rotation.set(s.pitch, s.yaw, s.roll, 'YXZ');
      group.updateMatrixWorld(true);
      if (cur?.rig) {
        const a = 0.015 + 0.04 * Math.abs(s.belly);
        flutterPh += Math.min(Math.max(s.t - lastT, 0), 0.1) * (2 + s.speed * 0.3);
        applyRig(cur.rig, s.sailPhi, s.hoist, a * Math.sin(flutterPh) * 1.5);
      }
      let hit = false;
      if (cur) {
        const a = cur.anchor;
        a.update(s.anchored, Math.min(Math.max(s.t - lastT, 0), 0.1));
        a.body.updateMatrixWorld();
        a.body.localToWorld(tip.set(0, -TIP, 0));
        if (s.anchored && !wasAnchored) armed = true;
        wasAnchored = s.anchored;
        // low gunwales: the stowed tip may already be under water, so fire on the first frame it is at/under
        const wy = waveHeight(tip.x + ox, tip.z + oz, s.t);
        if (armed && s.anchored && a.group.visible && tip.y <= wy) {
          armed = false;
          hit = true;
          splashAt.set(tip.x + ox, wy, tip.z + oz);
        }
      }
      lastT = s.t;
      return hit;
    },
    async setBoat(next) {
      wanted = isBoatId(next) ? next : DEFAULT_BOAT;
      if (wanted === id) return;
      const e = boatEntry(wanted),
        key = catalog.models[e.model];
      let inst: Instance;
      try {
        if (!key) throw new Error(`no asset "${e.model}"`);
        inst = withCaustics(
          instantiate(await loadModel(key.url), { outline: e.outline, sheet: 'Sail', doubleSided: true }),
        );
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
