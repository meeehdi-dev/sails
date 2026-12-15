/**
 * Cabin keepsakes: a small wall shelf holding one trinket per found poem (a wind chime, ship in a bottle, paper lantern or
 * figurehead, picked by the poem's theme and coloured from its palette), built with the cabin kit's toon materials.
 * `set` rebuilds only the trinkets (replaced geometries are released); materials are cached per colour and owned by the kit.
 */
import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  SphereGeometry,
  type Object3D,
  type ShaderMaterial,
} from 'three';
import { CABIN_LAYER } from '../render/toon.ts';
import { THEMES, THEME_IDS, type ThemeId } from '../world/themes.ts';
import type { FoundPoem } from '../poems/poems.ts';
import type { Kit } from './kit.ts';

/** Shelf length (m) and the slot spacing: the shelf holds this many trinkets, the most recently found. */
const SHELF_W = 1.0,
  SLOT = 0.2;
export const KEEPSAKE_CAP = Math.floor(SHELF_W / SLOT);

type Make = (
  kit: Kit,
  g: Group,
  m: (c: number, glow?: boolean) => ShaderMaterial,
  p: readonly [number, number, number, number],
  glass: ShaderMaterial,
) => void;
const THICK = 0.012;

const chime: Make = (kit, g, m, [wall, roof, acc, acc2]) => {
  const wood = m(roof),
    metal = m(acc);
  kit.part(g, new CylinderGeometry(0.01, 0.014, 0.22, 5), wood, 0.004).position.y = 0.11;
  const bar = kit.part(g, new BoxGeometry(0.15, 0.015, 0.03), wood, 0.004);
  bar.position.y = 0.22;
  for (const [i, x] of [-0.055, 0, 0.055].entries()) {
    const len = 0.09 + 0.03 * ((i + 1) % 3);
    kit
      .part(g, new CylinderGeometry(0.009, 0.009, len, 5), i === 1 ? m(acc2) : metal, 0.003)
      .position.set(x + 0.02, 0.21 - len / 2, 0.03);
  }
  kit.part(g, new SphereGeometry(0.02, 5, 4), m(wall), 0.003).position.set(0.02, 0.1, 0.03);
};

const bottle: Make = (kit, g, m, [wall, roof, acc], glass) => {
  kit.part(g, new CylinderGeometry(0.05, 0.05, 0.02, 7), m(roof), 0.004).position.y = 0.01; // stand
  const hull = kit.part(g, new BoxGeometry(0.07, 0.02, 0.025), m(wall), 0.003);
  hull.position.y = 0.04;
  kit.part(g, new CylinderGeometry(0.003, 0.003, 0.07, 3), m(roof), 0).position.y = 0.085;
  const sail = kit.part(g, new ConeGeometry(0.03, 0.06, 3), m(acc), 0.002);
  sail.position.set(0.004, 0.09, 0);
  sail.rotation.y = Math.PI / 2;
  kit.part(g, new CylinderGeometry(0.04, 0.04, 0.12, 8), glass, 0).position.y = 0.08;
  kit.part(g, new CylinderGeometry(0.014, 0.04, 0.05, 8), glass, 0).position.y = 0.165;
  kit.part(g, new CylinderGeometry(0.016, 0.014, 0.03, 6), m(wall), 0.003).position.y = 0.2;
};

const lantern: Make = (kit, g, m, [, roof, acc]) => {
  const body = kit.part(g, new IcosahedronGeometry(0.075, 1), m(acc, true), 0.004);
  body.position.y = 0.1;
  body.scale.y = 1.2;
  kit.part(g, new CylinderGeometry(0.03, 0.03, 0.012, 6), m(roof), 0.003).position.y = 0.2;
  kit.part(g, new CylinderGeometry(0.03, 0.03, 0.012, 6), m(roof), 0.003).position.y = 0.0;
  kit.part(g, new CylinderGeometry(0.004, 0.004, 0.05, 3), m(roof), 0).position.y = 0.23;
};

const figurehead: Make = (kit, g, m, [wall, roof, acc, acc2]) => {
  kit.part(g, new BoxGeometry(0.15, 0.05, 0.08), m(roof), 0.004).position.y = 0.025;
  const torso = kit.part(g, new ConeGeometry(0.05, 0.14, 6), m(acc), 0.004);
  torso.position.set(0, 0.12, 0);
  torso.rotation.z = -0.35; // leaning out over the bow
  const head = kit.part(g, new SphereGeometry(0.035, 6, 5), m(wall), 0.003);
  head.position.set(0.035, 0.2, 0);
  const crown = kit.part(g, new ConeGeometry(0.03, 0.05, 5), m(acc2), 0.003);
  crown.position.set(0.035, 0.245, 0);
};

/** Theme → shape, spread evenly over the 12 themes. */
const MAKERS: readonly Make[] = [chime, bottle, lantern, figurehead];
const makerOf = (t: ThemeId): Make => MAKERS[THEME_IDS.indexOf(t) % MAKERS.length]!;

export interface Keepsakes {
  readonly group: Group;
  /** Show the most recent `KEEPSAKE_CAP` of these (found order, oldest first). Cheap to call again with the same list. */
  set(found: readonly FoundPoem[]): void;
  dispose(): void;
}

/** A shelf whose top surface centre is at (x, y, z), against the back wall. */
export function createKeepsakes(kit: Kit, x: number, y: number, z: number): Keepsakes {
  const group = new Group();
  group.name = 'keepsakes';
  group.position.set(x, y, z);
  const wood = kit.mat(0x5c3a22),
    cache = new Map<string, ShaderMaterial>(),
    trinkets = new Group();
  const glassMat = kit.glass(0xcfe6ea, 0.035);
  // the plank and two brackets
  kit.part(group, new BoxGeometry(SHELF_W + 0.1, THICK * 1.5, 0.16), wood, 0.005).position.set(0, -THICK * 0.75, 0.08);
  for (const sx of [-0.4, 0.4])
    kit.part(group, new BoxGeometry(0.03, 0.08, 0.12), wood, 0.004).position.set(sx, -0.06, 0.07);
  group.add(trinkets);
  const mat = (c: number, glow = false): ShaderMaterial => {
    const k = `${c}${glow ? 'g' : ''}`;
    let m = cache.get(k);
    if (!m) cache.set(k, (m = kit.mat(c, glow ? { emissive: (c >> 1) & 0x7f7f7f } : {})));
    return m;
  };
  let shown = '';
  const clear = (): void => {
    for (let c = trinkets.children[0]; c; c = trinkets.children[0]) {
      kit.release(c);
      trinkets.remove(c);
    }
  };
  return {
    group,
    set(found) {
      const list = found.slice(-KEEPSAKE_CAP),
        sig = list.map((f) => f.cityId).join();
      if (sig === shown) return;
      shown = sig;
      clear();
      list.forEach((f, i) => {
        const pal = THEMES[f.theme].palette,
          g = new Group();
        const pick = (a: number[], j = 0): number => a[j % a.length]!;
        makerOf(f.theme)(
          kit,
          g,
          mat,
          [pick(pal.wall), pick(pal.roof), pick(pal.accent), pick(pal.accent, 1)],
          glassMat,
        );
        g.position.set((i - (list.length - 1) / 2) * SLOT, 0, 0.08);
        g.rotation.y = ((i % 2) - 0.5) * 0.4;
        g.traverse((o: Object3D) => o.layers.set(CABIN_LAYER));
        trinkets.add(g);
      });
    },
    dispose() {
      clear();
      group.removeFromParent();
    },
  };
}
