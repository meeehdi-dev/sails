import { ConeGeometry, CylinderGeometry, Group, Matrix4, Mesh, Quaternion, Vector3, type BufferGeometry, type Scene, type ShaderMaterial } from 'three';
import type { Circle } from '../boat/physics.ts';
import { catalog } from '../assets/catalog.ts';
import { createInstanced, loadModel, type InstancedSet, type LoadedModel } from '../render/models.ts';
import { addOutlined, toonMat } from '../render/toon.ts';
import type { Quality } from '../settings.ts';
import { DOCK_LEN, SAND_TOP, decorate, type Decor } from './decor.ts';
import { CELL, SAND, islandsNear, type IslandData } from './gen.ts';
import type { Origin } from './origin.ts';
import { setLiveIslands, type IslandInfo } from './query.ts';
import { WORLD_SPAWN, type Point } from './state.ts';

export { nearestIsland } from './query.ts';

/** Streaming radius around the centre of the boat's cell: 5x5 cells cover the ~250 m fog distance with a wide margin. */
const STREAM_R = CELL * 1.4;

interface Live { data: IslandData; group: Group; decor: Decor }

const PROPS = ['palm-a', 'palm-b', 'rock-a', 'rock-b', 'cliff', 'dock'] as const;
type PropName = (typeof PROPS)[number];
/** Outline width in model units (before the instance scale). */
const OUTLINE: Record<PropName, number> = { 'palm-a': 0.07, 'palm-b': 0.07, 'rock-a': 0.06, 'rock-b': 0.06, cliff: 0.1, 'dock': 0.06 };
const ROCK_SCALE = 0.7;
const _m = new Matrix4(), _q = new Quaternion(), _p = new Vector3(), _s = new Vector3(), _up = new Vector3(0, 1, 0);

export interface Islands {
  /** Collision circles (world coordinates) for stepBoat; the array and objects are reused. */
  circles: Circle[];
  /** Spawn/despawn when the boat's cell changed (or `force`); cheap no-op otherwise. */
  update(x: number, z: number, force?: boolean): void;
  /** low: no prop outlines and half the palms. */
  setQuality(q: Quality): void;
  /** Move every island by the origin (call after the origin changed). */
  reposition(): void;
  /** Change the seed / spawn and rebuild. */
  setWorld(seed: number, spawn: Point): void;
  dispose(): void;
}

export function createIslands(scene: Scene, origin: Origin, seed: number, spawn: Point = WORLD_SPAWN): Islands {
  // Shared by every island; never disposed per island.
  const sand = toonMat(0xe8d49a), grass = toonMat(0x4f9a5a), grass2 = toonMat(0x3f7f4d);
  
  const skirt = toonMat(0xe0cc92, { caus: 1 });
  const shared = new Set<ShaderMaterial>([sand, grass, grass2, skirt]);

  const live = new Map<string, Live>();
  const circles: Circle[] = [];
  const infos: IslandInfo[] = [];
  const models = new Map<PropName, LoadedModel>();
  let sets: InstancedSet[] = [];
  const decorRoot = new Group();
  let anchorX = 0, anchorZ = 0, quality: Quality = 'high';
  scene.add(decorRoot);
  const found: IslandData[] = [];
  let cellX = NaN, cellZ = NaN;

  function build({ x, z, r, h, peak2 }: IslandData): Group {
    const g = new Group();
    addOutlined(g, new CylinderGeometry(r, r * 1.3, 3, 9).translate(0, -0.5, 0), sand, 0.4);
    // sand skirt sloping to the seabed
    g.add(new Mesh(new CylinderGeometry(r * 1.25, r * 2.4, 8.8, 28, 1, true).translate(0, -4.6, 0), skirt));
    addOutlined(g, new ConeGeometry(r * 0.72, h, 7).translate(0, 1 + h / 2 - 0.5, 0), grass, 0.4);
    if (peak2) addOutlined(g, new ConeGeometry(r * 0.45, h * 0.7, 6).translate(r * 0.55, 1 + h * 0.35 - 0.5, r * 0.2), grass2, 0.4);
    g.position.set(x - origin.x, 0, z - origin.z);
    scene.add(g);
    return g;
  }

  function remove(l: Live): void {
    scene.remove(l.group);
    l.group.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      (o.geometry as BufferGeometry).dispose();
      const m = o.material as ShaderMaterial;
      if (!shared.has(m)) m.dispose(); // outline materials are per mesh
    });
  }

  function refresh(x: number, z: number): void {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    islandsNear((cx + 0.5) * CELL, (cz + 0.5) * CELL, STREAM_R, seed, found, spawn);
    const want = new Map<string, IslandData>();
    for (const d of found) want.set(`${d.x},${d.z}`, d);
    for (const [k, l] of live) if (!want.has(k)) { remove(l); live.delete(k); }
    for (const [k, d] of want) if (!live.has(k)) live.set(k, { data: d, group: build(d), decor: decorate(d, seed) });
    let n = 0;
    for (const { data } of live.values()) {
      const c = circles[n] ?? (circles[n] = { x: 0, z: 0, r: 0 });
      c.x = data.x; c.z = data.z; c.r = data.r * SAND;
      n++;
    }
    for (const { decor } of live.values()) {
      const dk = decor.dock;
      if (!dk) continue;
      const dx = Math.sin(dk.yaw), dz = Math.cos(dk.yaw);
      for (const t of [-0.1, 0.45]) { // mid-dock and tip: gentle bumps
        const c = circles[n] ?? (circles[n] = { x: 0, z: 0, r: 0 });
        c.x = dk.x + dx * DOCK_LEN * t; c.z = dk.z + dz * DOCK_LEN * t; c.r = 2.6;
        n++;
      }
    }
    circles.length = n;
    infos.length = 0;
    for (const { data, decor } of live.values()) {
      let tx = data.x, tz = data.z;
      if (decor.palms.length) {
        tx = tz = 0;
        for (const p of decor.palms) { tx += p.x; tz += p.z; }
        tx /= decor.palms.length; tz /= decor.palms.length;
      }
      infos.push({ x: data.x, z: data.z, r: data.r, hasTrees: decor.hasTrees, treesX: tx, treesZ: tz });
    }
    setLiveIslands(infos);
    rebuildDecor();
  }

  function clearSets(): void {
    for (const st of sets) st.dispose();
    sets = [];
  }

  /** One instanced set per prop type, in coordinates relative to the anchor (= the origin at build time). */
  function rebuildDecor(): void {
    clearSets();
    if (models.size < PROPS.length) return;
    anchorX = origin.x; anchorZ = origin.z;
    decorRoot.position.set(0, 0, 0);
    const lists = new Map<PropName, number[]>(PROPS.map((n) => [n, []]));
    const push = (n: PropName, x: number, y: number, z: number, yaw: number, sc: number): void => {
      lists.get(n)!.push(x - anchorX, y, z - anchorZ, yaw, sc);
    };
    const keep = quality === 'low' ? 2 : 1; // low: every other palm
    for (const { decor } of live.values()) {
      decor.palms.forEach((p, i) => { if (i % keep === 0) push(p.variant ? 'palm-b' : 'palm-a', p.x, SAND_TOP, p.z, p.yaw, p.scale); });
      for (const p of decor.rocks) push(p.variant ? 'rock-b' : 'rock-a', p.x, p.y, p.z, p.yaw, p.scale * ROCK_SCALE);
      if (decor.cliff) push('cliff', decor.cliff.x, 0.2, decor.cliff.z, decor.cliff.yaw, decor.cliff.scale);
      if (decor.dock) push('dock', decor.dock.x, 0.3, decor.dock.z, decor.dock.yaw, 1);
    }
    for (const n of PROPS) {
      const l = lists.get(n)!, count = l.length / 5;
      if (!count) continue;
      const set = createInstanced(models.get(n)!, count, { outline: quality === 'low' ? 0 : OUTLINE[n] });
      for (let i = 0; i < count; i++) {
        const o = i * 5;
        _q.setFromAxisAngle(_up, l[o + 3]!);
        _m.compose(_p.set(l[o]!, l[o + 1]!, l[o + 2]!), _q, _s.setScalar(l[o + 4]!));
        set.set(i, _m, (Math.abs(l[o]!) * 0.37 + Math.abs(l[o + 2]!) * 0.71) % 6.28);
      }
      set.commit();
      decorRoot.add(set.root);
      sets.push(set);
    }
  }

  for (const n of PROPS) {
    loadModel(catalog.models[n]!.url).then((m) => { models.set(n, m); rebuildDecor(); }).catch((e: unknown) => console.warn('decor model', n, e));
  }

  function clear(): void {
    clearSets();
    setLiveIslands([]);
    for (const l of live.values()) remove(l);
    live.clear();
    cellX = cellZ = NaN;
  }

  return {
    circles,
    update(x, z, force = false) {
      const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      if (!force && cx === cellX && cz === cellZ) return;
      cellX = cx; cellZ = cz;
      refresh(x, z);
    },
    setQuality(q) {
      if (q === quality) return;
      quality = q;
      rebuildDecor();
    },
    reposition() {
      decorRoot.position.set(anchorX - origin.x, 0, anchorZ - origin.z);
      for (const { data, group } of live.values()) group.position.set(data.x - origin.x, 0, data.z - origin.z);
    },
    setWorld(s, sp) { clear(); seed = s; spawn = sp; },
    dispose() { clear(); scene.remove(decorRoot); for (const m of shared) m.dispose(); },
  };
}
