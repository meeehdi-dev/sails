/**
 * The cabin aquarium: the biggest catch of each species, swimming as a school. Each fish is a fishing/mesh.ts mesh sharing ONE cabin
 * material (tail sway and night glow live in the shader). `sync` rebuilds the school when the log changes (cabin opening); `update` is
 * allocation-free. A fish's mesh carries its species id in userData, so a tap on it can open its log page.
 */
import { Group, MathUtils, type ShaderMaterial } from 'three';
import { createFishGeos, fishMesh, type FishGeos } from '../fishing/mesh.ts';
import type { FishEntry } from '../fishing/log.ts';
import { stepSchool, type SchoolFish, type TankBox } from '../fishing/school.ts';
import { speciesById } from '../fishing/species.ts';
import type { Mesh } from 'three';

export interface Aquarium {
  /** Rebuilds the fish from the log. Cheap when nothing changed. */
  sync(entries: readonly FishEntry[]): void;
  update(dt: number, T: number): void;
  readonly count: number;
  dispose(): void;
}

/** Longest fish in the tank (m) and the shortest: biggest legends are only a bit bigger than a minnow in a small tank. */
const MIN_LEN = 0.075,
  MAX_LEN = 0.27;
/** Body length in the tank from the species' real size. */
export const tankLength = (cm: number): number =>
  MathUtils.clamp(0.03 * Math.log2(Math.max(cm, 1)) - 0.06, MIN_LEN, MAX_LEN);

export function createAquarium(
  parent: Group,
  box: TankBox,
  fish: { mat: ShaderMaterial; ink: ShaderMaterial },
): Aquarium {
  const geos: FishGeos = createFishGeos();
  const school: SchoolFish[] = [],
    meshes: Mesh[] = [];
  let key = '';
  const clear = (): void => {
    for (const m of meshes) m.removeFromParent();
    meshes.length = 0;
    school.length = 0;
  };
  return {
    sync(entries) {
      const k = entries.map((e) => `${e.id}:${e.biggest}`).join();
      if (k === key) return;
      key = k;
      clear();
      entries.forEach((e, i) => {
        const sp = speciesById(e.id);
        if (!sp) return;
        const len = tankLength(e.biggest),
          dir = i % 2 ? 1 : -1,
          m = fishMesh(geos, sp, fish.mat, fish.ink);
        m.scale.setScalar(len);
        m.rotation.order = 'YXZ';
        parent.add(m);
        meshes.push(m);
        const a = i * 2.399963; // golden angle: an even spread through the tank
        school.push({
          x: Math.cos(a) * box.hx * 0.6,
          y: Math.sin(a * 1.7) * box.hy * 0.6,
          z: Math.sin(a * 0.9) * box.hz * 0.6,
          vx: dir * 0.05,
          vy: 0,
          vz: 0,
          spd: 0.05 + 0.05 / (1 + len * 8) + (i % 3) * 0.01,
          ph: i * 1.3,
          len,
        });
      });
    },
    update(dt, T) {
      stepSchool(school, dt, T, box);
      for (let i = 0; i < school.length; i++) {
        const s = school[i]!,
          m = meshes[i]!;
        m.position.set(s.x, s.y + Math.sin(T * 1.1 + s.ph) * 0.004, s.z);
        m.rotation.y = Math.atan2(-s.vx, -s.vz);
        m.rotation.x = Math.atan2(s.vy, Math.hypot(s.vx, s.vz)) * 0.6;
      }
    },
    get count() {
      return meshes.length;
    },
    dispose() {
      clear();
      geos.dispose();
    },
  };
}
