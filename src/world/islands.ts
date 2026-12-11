import { ConeGeometry, CylinderGeometry, Group, IcosahedronGeometry, Mesh, type BufferGeometry, type Scene, type ShaderMaterial } from 'three';
import type { Circle } from '../boat/physics.ts';
import { addOutlined, toonMat } from '../render/toon.ts';
import { CELL, SAND, islandsNear, type IslandData } from './gen.ts';
import type { Origin } from './origin.ts';
import { WORLD_SPAWN, type Point } from './state.ts';

/** Streaming radius around the centre of the boat's cell: 5x5 cells cover the ~250 m fog distance with a wide margin. */
const STREAM_R = CELL * 1.4;

interface Live { data: IslandData; group: Group }

export interface Islands {
  /** Collision circles (world coordinates) for stepBoat; the array and objects are reused. */
  circles: Circle[];
  /** Spawn/despawn when the boat's cell changed (or `force`); cheap no-op otherwise. */
  update(x: number, z: number, force?: boolean): void;
  /** Move every island by the origin (call after the origin changed). */
  reposition(): void;
  /** Change the seed / spawn and rebuild. */
  setWorld(seed: number, spawn: Point): void;
  dispose(): void;
}

export function createIslands(scene: Scene, origin: Origin, seed: number, spawn: Point = WORLD_SPAWN): Islands {
  // Shared by every island; never disposed per island.
  const sand = toonMat(0xe8d49a), grass = toonMat(0x4f9a5a), grass2 = toonMat(0x3f7f4d), rock = toonMat(0x7a7480);
  const skirt = toonMat(0xe0cc92, { caus: 1 });
  const shared = new Set<ShaderMaterial>([sand, grass, grass2, rock, skirt]);

  const live = new Map<string, Live>();
  const circles: Circle[] = [];
  const found: IslandData[] = [];
  let cellX = NaN, cellZ = NaN;

  function build({ x, z, r, h, peak2, rock: hasRock, rockAng }: IslandData): Group {
    const g = new Group();
    addOutlined(g, new CylinderGeometry(r, r * 1.3, 3, 9).translate(0, -0.5, 0), sand, 0.4);
    // sand skirt sloping to the seabed
    g.add(new Mesh(new CylinderGeometry(r * 1.25, r * 2.4, 8.8, 28, 1, true).translate(0, -4.6, 0), skirt));
    addOutlined(g, new ConeGeometry(r * 0.72, h, 7).translate(0, 1 + h / 2 - 0.5, 0), grass, 0.4);
    if (peak2) addOutlined(g, new ConeGeometry(r * 0.45, h * 0.7, 6).translate(r * 0.55, 1 + h * 0.35 - 0.5, r * 0.2), grass2, 0.4);
    if (hasRock) addOutlined(g, new IcosahedronGeometry(r * 0.22, 0).translate(Math.cos(rockAng) * r * 0.95, 0.2, Math.sin(rockAng) * r * 0.95), rock, 0.3);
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
    for (const [k, d] of want) if (!live.has(k)) live.set(k, { data: d, group: build(d) });
    let n = 0;
    for (const { data } of live.values()) {
      const c = circles[n] ?? (circles[n] = { x: 0, z: 0, r: 0 });
      c.x = data.x; c.z = data.z; c.r = data.r * SAND;
      n++;
    }
    circles.length = n;
  }

  function clear(): void {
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
    reposition() {
      for (const { data, group } of live.values()) group.position.set(data.x - origin.x, 0, data.z - origin.z);
    },
    setWorld(s, sp) { clear(); seed = s; spawn = sp; },
    dispose() { clear(); for (const m of shared) m.dispose(); },
  };
}
