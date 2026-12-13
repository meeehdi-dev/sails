/**
 * Toy boats for the cabin: a miniature of every catalog boat (the real GLB geometry, scaled down, cabin cel material with its vertex
 * colours and an ink outline), each on a little wooden cradle. The CURRENT boat sits on the desk; while the picker is open the others
 * line up left and right of it and slide as the focus moves (`focus`), and the cabin camera comes in close (`k`).
 *
 * Per frame `update` moves a handful of groups and allocates nothing. Hidden toys are detached from the scene (raycasts and the
 * hover label's bounds ignore detached objects, three's Raycaster does not check `visible`).
 */
import { BoxGeometry, Group, Mesh, Raycaster, type Object3D } from 'three';
import { catalog } from '../assets/catalog.ts';
import { BOATS, type BoatEntry } from '../boat/catalog.ts';
import { loadModel } from '../render/models.ts';
import { CABIN_LAYER } from '../render/toon.ts';
import type { Kit } from './kit.ts';

/** Where the current toy stands (desk top, front of the desk), and the line-up spacing. */
export const TOY_AT = { x: 0.2, z: -0.68 };
const SPACING = 0.6,
  TOY_LEN = 0.4,
  TOY_H = 0.46,
  FOCUS_SCALE = 1.3;

export interface Toys {
  /** The registry's 3D object for the boat item: the desk toy (and, while picking, the line-up). */
  readonly group: Group;
  /** The boat shown on the desk. */
  setCurrent(id: string): void;
  /** The picker: line the boats up with `i` in the middle, or put them away (null). */
  focus(i: number | null): void;
  readonly picking: boolean;
  /** Eased 0..1 amount of the line-up (drives the camera). */
  readonly k: number;
  update(dt: number, T: number, reduced: boolean): void;
  /** Index of the toy under the ray (camera already set), or -1. */
  pick(ray: Raycaster): number;
  dispose(): void;
}

export function createToys(kit: Kit, deskY: number): Toys {
  const group = new Group();
  group.name = 'boat';
  const toyMat = kit.mat(0xffffff, { vertexColors: true }),
    standMat = kit.mat(0x8a5a33),
    pegMat = kit.mat(0xd9a441, { emissive: 0x2a1c05 });
  const toys: (Group | null)[] = BOATS.map(() => null);
  const attached: boolean[] = BOATS.map(() => false);
  let cur = 0,
    want: number | null = null,
    scroll = 0,
    k = 0,
    gone = false;

  async function build(e: BoatEntry, i: number): Promise<void> {
    const url = catalog.models[e.model]?.url;
    if (!url) return;
    const m = await loadModel(url).catch(() => null);
    if (!m || gone) return;
    const toy = new Group();
    toy.userData['toy'] = i;
    // cradle: a plank with two chocks, under the keel
    kit.part(toy, new BoxGeometry(0.46, 0.025, 0.15), standMat, 0.005).position.y = 0.0125;
    for (const sx of [-0.12, 0.12]) {
      const c = kit.part(toy, new BoxGeometry(0.05, 0.05, 0.12), standMat, 0.004);
      c.position.set(sx, 0.045, 0);
    }
    kit.part(toy, new BoxGeometry(0.07, 0.012, 0.04), pegMat, 0.003).position.set(0, 0.031, 0.075);
    // the boat: bow (-Z) turned to the right and a touch toward the viewer, normalised to a toy's length and height
    const body = new Group();
    const len = Math.max(m.bbox.max.z - m.bbox.min.z, 1e-3),
      s = Math.min(TOY_LEN / len, TOY_H / Math.max(m.bbox.max.y - m.bbox.min.y, 1e-3));
    body.scale.setScalar(s);
    body.rotation.y = -Math.PI / 2 - 0.3;
    toy.add(body);
    // (rotation is about the boat's own centre: centre it first so the toy stays over the cradle)
    const cx = (m.bbox.max.x + m.bbox.min.x) / 2,
      cz = (m.bbox.max.z + m.bbox.min.z) / 2;
    const pivot = new Group();
    pivot.position.set(-cx, -m.bbox.min.y + 0.06 / s, -cz);
    body.add(pivot);
    m.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const geo = o.geometry.clone(); // the GLB's geometry is shared with the real boat: never touch it
      geo.applyMatrix4(o.matrixWorld);
      kit.part(pivot, geo, toyMat, 0.012 / s);
    });
    toy.traverse((o) => o.layers.set(CABIN_LAYER));
    toys[i] = toy;
  }
  // Only the current boat's GLB loads up front; the rest on the first picker open.
  const started: boolean[] = BOATS.map(() => false);
  const ensure = (i: number): void => {
    if (started[i]) return;
    started[i] = true;
    void build(BOATS[i]!, i);
  };

  const place = (i: number, on: boolean): void => {
    const t = toys[i];
    if (!t) return;
    if (on && !attached[i]) group.add(t);
    else if (!on && attached[i]) group.remove(t);
    attached[i] = on;
  };

  return {
    group,
    setCurrent(id) {
      const i = BOATS.findIndex((b) => b.id === id);
      if (i >= 0 && i !== cur) {
        cur = i;
        if (want === null) scroll = i;
      }
      if (i >= 0) ensure(i);
    },
    focus(i) {
      want = i;
      if (i !== null) BOATS.forEach((_, j) => ensure(j));
    },
    get picking() {
      return want !== null;
    },
    get k() {
      return k;
    },
    update(dt, T, reduced) {
      const target = want === null ? 0 : 1;
      k = reduced ? target : k + Math.sign(target - k) * Math.min(Math.abs(target - k), dt / 0.55);
      const to = want ?? cur;
      scroll = reduced ? to : scroll + (to - scroll) * (1 - Math.exp(-dt * 9));
      const ek = k * k * (3 - 2 * k);
      for (let i = 0; i < toys.length; i++) {
        const t = toys[i];
        if (!t) continue;
        const d = Math.abs(i - scroll),
          focus = Math.max(0, 1 - d);
        // the current toy is always there; the rest grow out of the desk as the line-up opens
        const vis = i === cur ? 1 : ek,
          sc = vis * (1 + (FOCUS_SCALE - 1) * focus * k);
        place(i, sc > 0.02);
        t.scale.setScalar(Math.max(sc, 0.001));
        t.position.set(
          TOY_AT.x + (i - scroll) * SPACING * (0.35 + 0.65 * ek),
          deskY + (reduced ? 0 : Math.sin(T * 1.3 + i * 1.7) * 0.004 * (0.4 + focus)),
          TOY_AT.z + 0.1 * focus * k,
        );
        t.rotation.z = reduced ? 0 : Math.sin(T * 1.1 + i * 2.1) * 0.025 * (0.3 + focus);
      }
    },
    pick(ray) {
      const hit = ray.intersectObject(group, true)[0];
      for (let o: Object3D | null = hit?.object ?? null; o; o = o.parent) {
        const i = o.userData['toy'];
        if (typeof i === 'number') return i;
      }
      return -1;
    },
    dispose() {
      gone = true; // late model loads are dropped; geometry and materials belong to the kit
      group.removeFromParent();
    },
  };
}
