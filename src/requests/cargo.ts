// Cargo on the deck: one object per active request, parented to the boat's deck slots (boat/model.ts).
// Parcel and plant are cel-shaded primitives; the cat and the sailor are the CC0 GLBs with a sitting / idle clip.
// Models load on first use; the mixers tick only for the animals actually aboard. No per-frame allocation.
import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  LoopOnce,
  type Object3D,
} from 'three';
import { catalog } from '../assets/catalog.ts';
import { disposeInstance, instantiate, loadModel, type Instance } from '../render/models.ts';
import { addOutlined, markShadow, toonMat } from '../render/toon.ts';
import type { Cargo } from './requests.ts';

export interface CargoView {
  /** Show these requests' cargo. A request keeps its deck slot while it is aboard; extra slots are emptied. */
  set(items: readonly { id: string; cargo: Cargo }[]): void;
  update(dt: number): void;
}

const OUT = 0.025;

function parcel(): Group {
  const g = new Group();
  addOutlined(g, new BoxGeometry(0.5, 0.34, 0.38).translate(0, 0.17, 0), toonMat(0xc79a5f), OUT);
  // twine, crossed: two thin bands a hair proud of the box
  addOutlined(g, new BoxGeometry(0.06, 0.352, 0.4).translate(0, 0.17, 0), toonMat(0x7a4f2b), 0.01);
  addOutlined(g, new BoxGeometry(0.52, 0.352, 0.05).translate(0, 0.17, 0), toonMat(0x7a4f2b), 0.01);
  addOutlined(g, new BoxGeometry(0.2, 0.01, 0.14).translate(0.1, 0.345, 0.1), toonMat(0xf1e6c8), 0.01); // label
  return g;
}

function plant(k = 1): Group {
  const g = new Group();
  g.scale.setScalar(k);
  addOutlined(g, new CylinderGeometry(0.2, 0.14, 0.26, 8).translate(0, 0.13, 0), toonMat(0xb5603d), OUT);
  addOutlined(g, new CylinderGeometry(0.21, 0.21, 0.05, 8).translate(0, 0.27, 0), toonMat(0xc26f49), OUT);
  const leaf = toonMat(0x4f9d54);
  addOutlined(g, new IcosahedronGeometry(0.2, 0).scale(1, 0.9, 1).translate(0, 0.46, 0), leaf, OUT);
  addOutlined(g, new IcosahedronGeometry(0.13, 0).translate(0.15, 0.4, 0.06), toonMat(0x6bb35f), OUT);
  addOutlined(g, new IcosahedronGeometry(0.12, 0).translate(-0.12, 0.42, -0.08), toonMat(0x3f8a4a), OUT);
  addOutlined(g, new ConeGeometry(0.05, 0.1, 5).translate(0, 0.66, 0), toonMat(0xf08aa0), 0.015); // a bud
  return g;
}

const GLB: Record<'cat' | 'fisherman', { key: string; clip: string; scale: number; yaw: number; color?: number }> = {
  cat: { key: 'cat', clip: 'Idle', scale: 1.8, yaw: Math.PI, color: 0xe3b27a },
  fisherman: { key: 'fisherman', clip: 'Sitting', scale: 0.8, yaw: Math.PI },
};
/** Sitting pose (model units): hips sit this far above the feet, and lean this far forward (+z) of the root. */
const SEAT_H = 0.33,
  SEAT_LEAN = 0.35;
const OUTLINE_M = 0.05;

function animal(kind: 'cat' | 'fisherman', done: (o: Object3D, inst: Instance) => void): void {
  const spec = GLB[kind],
    e = catalog.models[spec.key];
  if (!e) return;
  void loadModel(e.url)
    .then((m) => {
      const s = spec.scale,
        k = m.scene.getObjectByProperty('isMesh', true)?.matrixWorld.getMaxScaleOnAxis() ?? 1; // outline width is in geometry units
      const inst = instantiate(m, { outline: OUTLINE_M / (s * k), ...(spec.color ? { color: spec.color } : {}) });
      const body = inst.root,
        out = new Group();
      body.scale.setScalar(s);
      body.rotation.y = spec.yaw;
      body.position.y = -m.bbox.min.y * s; // feet on the deck
      const clip = m.animations.find((c) => c.name.endsWith(spec.clip));
      if (kind === 'fisherman') {
        // seated on a little stool: feet stay on the deck, hips rest on the seat; he holds the pose once seated
        const h = SEAT_H * s;
        body.position.z = SEAT_LEAN * s;
        addOutlined(out, new BoxGeometry(0.46, h, 0.4).translate(0, h / 2, 0), toonMat(0x8a6038), 0.025);
        const act = clip && inst.mixer?.clipAction(clip);
        if (act) {
          act.setLoop(LoopOnce, 1);
          act.clampWhenFinished = true;
          act.play();
        }
      } else inst.play(clip?.name);
      markShadow(inst.root);
      out.add(body);
      markShadow(out);
      done(out, inst);
    })
    .catch((err: unknown) => console.warn(`cargo "${kind}" failed to load`, err));
}

interface Slot {
  id: string | null;
  kind: Cargo | null;
  obj: Object3D | null;
  inst: Instance | null;
  /** Bumps on every change so a late GLB load can tell it was superseded. */
  gen: number;
}

export function createCargo(slots: readonly Group[]): CargoView {
  const list: Slot[] = slots.map(() => ({ id: null, kind: null, obj: null, inst: null, gen: 0 }));

  function clear(s: Slot): void {
    s.gen++;
    if (s.inst) disposeInstance(s.inst);
    else
      s.obj?.traverse((o) => {
        const m = o as unknown as { geometry?: { dispose(): void }; material?: { dispose(): void } };
        m.geometry?.dispose();
        m.material?.dispose();
      });
    s.obj?.removeFromParent();
    s.obj = s.inst = s.kind = s.id = null;
  }

  return {
    set(items) {
      for (const s of list) if (s.id !== null && !items.some((q) => q.id === s.id)) clear(s);
      for (const q of items) {
        if (list.some((s) => s.id === q.id)) continue;
        const i = list.findIndex((s) => s.id === null);
        if (i < 0) break;
        const s = list[i]!;
        s.id = q.id;
        s.kind = q.cargo;
        if (q.cargo === 'parcel' || q.cargo === 'plant' || q.cargo === 'cutting') {
          s.obj = q.cargo === 'parcel' ? parcel() : plant(q.cargo === 'cutting' ? 0.6 : 1);
          markShadow(s.obj);
          slots[i]!.add(s.obj);
        } else {
          const g = s.gen;
          animal(q.cargo, (o, inst) => {
            if (s.gen !== g) {
              disposeInstance(inst);
              return;
            }
            s.obj = o;
            s.inst = inst;
            slots[i]!.add(o);
          });
        }
      }
    },
    update(dt) {
      for (let i = 0; i < list.length; i++) list[i]!.inst?.mixer?.update(dt);
    },
  };
}
