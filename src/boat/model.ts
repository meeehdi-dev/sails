import { AlwaysStencilFunc, BackSide, BoxGeometry, BufferGeometry, ConeGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, IcosahedronGeometry, Mesh, MeshBasicMaterial, ReplaceStencilOp, PointLight, Raycaster, ShaderMaterial, Vector3, type Object3D, type Scene } from 'three';
import { catalog } from '../assets/catalog.ts';
import { disposeInstance, instantiate, loadModel, type Instance } from '../render/models.ts';
import { addOutlined, markShadow, toonMat } from '../render/toon.ts';
import { G } from '../uniforms.ts';
import { convexHull, insetConvex, type P2 } from './mask.ts';
import { DEFAULT_BOAT, boatEntry, isBoatId, type BoatEntry } from './catalog.ts';
import type { BoatState } from './physics.ts';

const HULL = 0xc4503a, WOOD = 0xd9b27c, DARK = 0x6b4a2f;

// Triangular grid (mast edge at z=0, boom along +z), double-sided, billows in the vertex shader.
function sailGeometry(): BufferGeometry {
  const N = 6, M = 6, H = 3.2, W = 2.4, pos: number[] = [], nor: number[] = [], idx: number[] = [];
  for (let i = 0; i <= N; i++) for (let j = 0; j <= M; j++) {
    const f = i / N;
    pos.push(0, f * H, (W * (1 - f) * j) / M);
    nor.push(1, 0, 0);
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
    const a = i * (M + 1) + j, b = a + 1, c = a + M + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** Layer of the water masks: the main pass enables it, the under pass doesn't (see render/renderer.ts). */
export const MASK_LAYER = 1;
/** Draw order of the masks: after the opaque scene (depth-tested against the hull), before the ocean (see ocean.ts). */
export const MASK_ORDER = 1, OCEAN_ORDER = 2;
const maskMat = new MeshBasicMaterial({
  colorWrite: false, depthWrite: false, depthTest: true, side: DoubleSide,
  stencilWrite: true, stencilRef: 1, stencilFunc: AlwaysStencilFunc, stencilZPass: ReplaceStencilOp,
});

/** Flat cap (boat space) over the hull interior at `y`, shrunk by `inset`; it stencils the ocean out of the hull. */
function addWaterMask(holder: Group, pts: readonly P2[], y: number, inset = 0.04): Mesh {
  const poly = insetConvex(convexHull(pts), inset), pos: number[] = [], idx: number[] = [];
  for (const [x, z] of poly) pos.push(x, y, z);
  for (let i = 1; i < poly.length - 1; i++) idx.push(0, i, i + 1);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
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
  /** Swap the boat. Keeps the current one until the new one is loaded; a failed load falls back to Classic. */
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
  const bottom = footY - 0.06, top = y - 0.15; // the foot sinks a little into the deck
  addOutlined(group, new CylinderGeometry(0.04, 0.05, top - bottom, 5).translate(x, (bottom + top) / 2, z), toonMat(DARK), 0.03);
  const bulbMat = toonMat(0xffc060, { emissive: 0xffa040 });
  const bulb = addOutlined(group, new IcosahedronGeometry(0.17, 1).translate(x, y, z), bulbMat, 0.04);
  addOutlined(group, new ConeGeometry(0.22, 0.2, 6).translate(x, y + 0.25, z), toonMat(0x2a2a33), 0.03);
  const light = new PointLight(0xffa040, 1, 25);
  bulb.add(light);
  light.position.set(x, y, z);
  return {
    light, root: group,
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
  /** Classic only. */
  sailPivot?: Group;
  /** GLB only. */
  inst?: Instance;
  flutter?: Object3D;
}

function buildClassic(): Current {
  const holder = new Group();
  addOutlined(holder, new BoxGeometry(1.6, 0.7, 2.6).translate(0, 0, 0.5), toonMat(HULL), 0.07);
  const bow = new ConeGeometry(1.131, 1.8, 4).rotateY(Math.PI / 4).rotateX(-Math.PI / 2).scale(1, 0.4375, 1).translate(0, 0, -1.7);
  addOutlined(holder, bow, toonMat(HULL), 0.07);
  addOutlined(holder, new BoxGeometry(1.5, 0.08, 2.5).translate(0, 0.37, 0.5), toonMat(WOOD), 0.04);
  addOutlined(holder, new BoxGeometry(0.8, 0.45, 0.9).translate(0, 0.6, 0.7), toonMat(0xefe3c4), 0.05);
  addOutlined(holder, new CylinderGeometry(0.06, 0.08, 4.0, 6).translate(0, 2.4, -0.3), toonMat(DARK), 0.04);

  const sailPivot = new Group();
  sailPivot.position.set(0, 0.95, -0.3);
  holder.add(sailPivot);
  addOutlined(sailPivot, sailGeometry(), toonMat(0xf3ead2, { side: DoubleSide, sail: 1 }), 0, true);
  addOutlined(sailPivot, new BoxGeometry(0.07, 0.07, 2.5).translate(0, 0, 1.25), toonMat(DARK), 0.03);
  const mask = addWaterMask(holder, [[-0.8, 1.8], [0.8, 1.8], [0.8, -0.8], [0, -2.6], [-0.8, -0.8]], 0.42);
  markShadow(holder, true);
  const lantern = addLantern(holder, new Vector3(0, 1.8, 1.7));
  markShadow(lantern.root); // sun/moon shadow only: in the lamp's own cube it would self-occlude
  return { holder, mask, sailPivot, lantern };
}

function buildGlb(e: BoatEntry, inst: Instance): Current {
  const holder = new Group();
  inst.root.position.y = e.y ?? 0;
  holder.add(inst.root);
  // water mask: every vertex under the gunwale (the sail/mast/bowsprit above it are ignored), projected to the boat's XZ plane
  holder.updateMatrixWorld(true);
  const gun = (e.gunwale ?? 0.4) + (e.y ?? 0), v = new Vector3(), pts: P2[] = [];
  inst.root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const p = o.geometry.getAttribute('position');
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); if (v.y <= gun) pts.push([v.x, v.z]); }
  });
  const mask = addWaterMask(holder, pts, gun);
  const flutter = e.sail ? inst.root.getObjectByName('Sail') ?? undefined : undefined;
  // lantern: the post foot rests on whatever the boat's top surface is under (x, z) (ray from just above the gunwale; outlines skipped)
  const [lx, lz] = e.lamp ?? [-0.4, 1.9], solids: Mesh[] = [];
  inst.root.traverse((o) => { if (o instanceof Mesh && (o.material as ShaderMaterial).side !== BackSide) solids.push(o); });
  const hit = new Raycaster(new Vector3(lx, gun + 1, lz), new Vector3(0, -1, 0)).intersectObjects(solids, false)[0];
  const footY = hit ? hit.point.y : gun;
  markShadow(holder, true);
  const lantern = addLantern(holder, new Vector3(lx, footY + LAMP_H, lz), footY);
  markShadow(lantern.root);
  return { holder, mask, inst, flutter, lantern };
}

/** Boat, local forward = -Z. Starts as Classic; call setBoat to swap. */
export function createBoat(scene: Scene): BoatModel {
  const group = new Group();
  scene.add(group);
  let cur = buildClassic();
  group.add(cur.holder);
  let id = DEFAULT_BOAT, wanted = DEFAULT_BOAT;
  let flutterPh = 0, lastT = 0; // integrated phase: sin(t * w(speed)) would jump by t*dw whenever the speed changes

  function swap(next: Current, nextId: string): void {
    const old = cur;
    old.mask.geometry.dispose(); // (the shared mask material stays)
    cur = next;
    id = nextId;
    group.add(next.holder);
    if (old.inst) { disposeInstance(old.inst); disposeTree(old.lantern.root); } // GLB geometry/materials are cached: keep them
    if (old.inst) old.holder.removeFromParent(); else disposeTree(old.holder);
  }

  return {
    group,
    updateLamp: (on, t, fade) => cur.lantern.update(on, t, fade),
    apply(s, ox, oz) {
      group.position.set(s.x - ox, s.heave + 0.1, s.z - oz);
      group.rotation.set(s.pitch, s.yaw, s.roll, 'YXZ');
      group.updateMatrixWorld(true);
      if (cur.sailPivot) cur.sailPivot.rotation.y = s.sailPhi;
      if (cur.flutter) {
        const a = 0.015 + 0.04 * Math.abs(s.belly);
        flutterPh += Math.min(Math.max(s.t - lastT, 0), 0.1) * (2 + s.speed * 0.3);
        cur.flutter.rotation.y = a * Math.sin(flutterPh);
        cur.flutter.rotation.z = a * 0.5 * Math.sin(flutterPh * 1.3 + 1);
      }
      G.uBelly.value = cur.sailPivot ? s.belly : 0;
      lastT = s.t;
    },
    async setBoat(next) {
      wanted = isBoatId(next) ? next : DEFAULT_BOAT;
      if (wanted === id) return;
      const e = boatEntry(wanted), key = e.model && catalog.models[e.model];
      if (!e.model || !key) { swap(buildClassic(), 'classic'); return; }
      let inst: Instance;
      try {
        inst = instantiate(await loadModel(key.url), { outline: e.outline, sheet: 'Sail', doubleSided: true });
      } catch (err) {
        console.warn(`boat "${e.id}" failed to load, using Classic`, err);
        if (wanted === e.id) { wanted = DEFAULT_BOAT; if (id !== 'classic') swap(buildClassic(), 'classic'); }
        return;
      }
      if (wanted !== e.id || id === e.id) { disposeInstance(inst); return; } // superseded, or a duplicate request already swapped
      swap(buildGlb(e, inst), e.id);
    },
  };
}
