// Shared helpers for the wildlife actors: pose math, instanced slot pools, the white spray particles.
import {
  Euler,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  SkinnedMesh,
  Vector3,
  type BufferGeometry,
  type Object3D,
  type Scene,
} from 'three';
import { toonMat } from '../render/toon.ts';
import type { NearestIsland } from '../world/state.ts';
import type { InstancedSet, LoadedModel } from '../render/models.ts';

export type EventType =
  | 'fishJump'
  | 'dolphinJump'
  | 'dolphinBreath'
  | 'gullCall'
  | 'whaleBlow'
  | 'whaleSong'
  | 'whaleSighted'
  | 'splash';
/** World coordinates. The object passed to listeners is reused: copy what you need. */
export interface WildlifeEvent {
  type: EventType;
  x: number;
  y: number;
  z: number;
  size: number;
}

/** Per-frame context shared by every actor (one scratch object, mutated by update()). */
export interface Ctx {
  dt: number;
  T: number;
  ox: number;
  oz: number;
  hour: number;
  bx: number;
  bz: number;
  yaw: number;
  speed: number;
  /** Boat forward / right unit vectors (xz). */
  fx: number;
  fz: number;
  rx: number;
  rz: number;
  /** Nearest island to a world point (scratch object, valid until the next call), null when none is near. */
  shore(x: number, z: number): NearestIsland | null;
  emit(type: EventType, x: number, y: number, z: number, size: number): void;
  spray: Spray;
}

export interface Actor {
  kind: 'fish' | 'dolphins' | 'stork' | 'manta' | 'shark' | 'whale';
  /** Skinned/morph instances (each owns a mixer). */
  animated: number;
  /** false = finished: remove and dispose. */
  update(c: Ctx): boolean;
  dispose(): void;
}

export const TAU = Math.PI * 2;
export const rand = (a: number, b: number): number => a + Math.random() * (b - a);
export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const wrapPi = (a: number): number => a - TAU * Math.floor((a + Math.PI) / TAU);
/** Yaw whose forward (-Z rotated about Y) points along (vx, vz). */
export const yawOf = (vx: number, vz: number): number => Math.atan2(-vx, -vz);
/** Grow in over `rin` s, shrink out over the last `rout` s of `life`. */
export const fadeOf = (age: number, life: number, rin: number, rout: number): number =>
  Math.min(smooth(0, rin, age), smooth(life, life - rout, age));

const _e = new Euler(),
  _q = new Quaternion(),
  _p = new Vector3(),
  _s = new Vector3(),
  _m = new Matrix4();
const ZERO = new Matrix4().makeScale(1e-5, 1e-5, 1e-5);

export function setPose(
  o: Object3D,
  lx: number,
  y: number,
  lz: number,
  yaw: number,
  pitch: number,
  bank: number,
  scale: number,
): void {
  o.position.set(lx, y, lz);
  o.quaternion.setFromEuler(_e.set(pitch, yaw, bank, 'YXZ'));
  o.scale.setScalar(Math.max(scale, 1e-4));
  o.visible = scale > 0.02;
}

/** Instance matrix: translation + yaw/pitch/bank + uniform scale. */
export function poseMatrix(
  out: Matrix4,
  lx: number,
  y: number,
  lz: number,
  yaw: number,
  pitch: number,
  bank: number,
  scale: number,
): Matrix4 {
  _q.setFromEuler(_e.set(pitch, yaw, bank, 'YXZ'));
  return out.compose(_p.set(lx, y, lz), _q, _s.setScalar(Math.max(scale, 1e-5)));
}

/** Slots of one InstancedSet; unused slots are collapsed to a point. The set's root is hidden while empty. */
export interface Pool {
  set: InstancedSet;
  alloc(): number;
  free(i: number): void;
  put(i: number, m: Matrix4, phase?: number): void;
  /** Call once per frame. */
  commit(): void;
}
export function createPool(set: InstancedSet): Pool {
  const freeList: number[] = [];
  for (let i = set.count - 1; i >= 0; i--) {
    freeList.push(i);
    set.set(i, ZERO);
  }
  let used = 0,
    dirty = true;
  set.root.visible = false;
  return {
    set,
    alloc() {
      const i = freeList.pop();
      if (i === undefined) return -1;
      used++;
      dirty = true;
      return i;
    },
    free(i) {
      set.set(i, ZERO);
      freeList.push(i);
      used--;
      dirty = true;
    },
    put(i, m, phase) {
      set.set(i, m, phase);
      dirty = true;
    },
    commit() {
      set.root.visible = used > 0;
      if (dirty) {
        set.commit();
        dirty = used > 0;
      }
    },
  };
}

/** A static copy of a skinned model in its bind pose (createInstanced skips SkinnedMesh): vertices are skinned once on the CPU. */
export function bindPoseModel(m: LoadedModel): LoadedModel {
  const g = new Group();
  const v = new Vector3();
  m.scene.updateMatrixWorld(true);
  m.scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    let geo = o.geometry as BufferGeometry;
    if (o instanceof SkinnedMesh) {
      o.skeleton.update();
      geo = geo.clone();
      const pos = geo.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        o.getVertexPosition(i, v);
        pos.setXYZ(i, v.x, v.y, v.z);
      }
      geo.deleteAttribute('skinIndex');
      geo.deleteAttribute('skinWeight');
      geo.computeVertexNormals();
    }
    const p = new Mesh(geo, o.material);
    o.matrixWorld.decompose(p.position, p.quaternion, p.scale);
    g.add(p);
  });
  g.updateMatrixWorld(true);
  return { scene: g, animations: [], bbox: m.bbox, url: `${m.url}#bind` };
}

export interface Spray {
  /** Burst of `n` droplets at world (x,y,z); `size` scales the droplets and the speed. */
  splash(x: number, y: number, z: number, size: number): void;
  /** One droplet: world position, velocity (m/s), life (s), size (m), gravity (m/s²). */
  emit(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    g: number,
  ): void;
  /** One upward whale-spout puff. */
  puff(x: number, y: number, z: number): void;
  update(dt: number, ox: number, oz: number): void;
  dispose(): void;
}

/** White cel-style droplets in ONE instanced draw call. */
/** `surface(x, z)` (world): droplets die when they fall back below it. */
export function createSpray(scene: Scene, n = 96, surface?: (x: number, z: number) => number): Spray {
  const geo = new IcosahedronGeometry(1, 0);
  const mat = toonMat(0xffffff, { emissive: 0x4a5a6a });
  const im = new InstancedMesh(geo, mat, n);
  im.frustumCulled = false;
  scene.add(im);
  const px = new Float32Array(n),
    py = new Float32Array(n),
    pz = new Float32Array(n);
  const vx = new Float32Array(n),
    vy = new Float32Array(n),
    vz = new Float32Array(n);
  const age = new Float32Array(n).fill(1e9),
    life = new Float32Array(n).fill(1),
    sz = new Float32Array(n),
    grav = new Float32Array(n);
  let next = 0;
  function add(
    x: number,
    y: number,
    z: number,
    ax: number,
    ay: number,
    az: number,
    l: number,
    s: number,
    g: number,
  ): void {
    const i = next;
    next = (next + 1) % n;
    px[i] = x;
    py[i] = y;
    pz[i] = z;
    vx[i] = ax;
    vy[i] = ay;
    vz[i] = az;
    age[i] = 0;
    life[i] = l;
    sz[i] = s;
    grav[i] = g;
  }
  return {
    emit: add,
    splash(x, y, z, size) {
      const cnt = Math.round(clamp(4 + size * 3, 4, 14));
      for (let k = 0; k < cnt; k++) {
        const a = Math.random() * TAU,
          sp = (0.6 + Math.random()) * (0.8 + size * 0.5);
        add(
          x,
          y,
          z,
          Math.cos(a) * sp,
          (1.5 + Math.random() * 2) * (0.8 + size * 0.35),
          Math.sin(a) * sp,
          0.7 + Math.random() * 0.5,
          0.07 + size * 0.07 * (0.6 + Math.random() * 0.8),
          9,
        );
      }
    },
    puff(x, y, z) {
      add(
        x,
        y,
        z,
        (Math.random() - 0.5) * 1.6,
        7 + Math.random() * 2.5,
        (Math.random() - 0.5) * 1.6,
        1.3 + Math.random() * 0.5,
        0.35 + Math.random() * 0.3,
        5,
      );
    },
    update(dt, ox, oz) {
      for (let i = 0; i < n; i++) {
        let s = 1e-5;
        if (age[i]! < life[i]!) {
          age[i]! += dt;
          vy[i]! -= grav[i]! * dt;
          px[i]! += vx[i]! * dt;
          py[i]! += vy[i]! * dt;
          pz[i]! += vz[i]! * dt;
          if (surface && vy[i]! < 0 && py[i]! < surface(px[i]!, pz[i]!)) age[i] = life[i]!;
          const u = age[i]! / life[i]!;
          s = Math.max(1e-5, sz[i]! * Math.sin(Math.PI * Math.min(1, Math.pow(u, 0.6))));
        }
        im.setMatrixAt(i, _m.compose(_p.set(px[i]! - ox, py[i]!, pz[i]! - oz), _q.identity(), _s.setScalar(s)));
      }
      im.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      im.removeFromParent();
      im.dispose();
      geo.dispose();
      mat.dispose();
    },
  };
}
