import {
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type Scene,
  type ShaderMaterial,
} from 'three';
import type { Circle } from '../boat/physics.ts';
import { catalog } from '../assets/catalog.ts';
import { createInstanced, loadModel, type InstancedSet, type LoadedModel } from '../render/models.ts';
import { LAMP_LAYER, SHADOW_LAYER, addOutlined, flat, markShadow, toonMat } from '../render/toon.ts';
import type { Quality } from '../settings.ts';
import { LANDMARK_R, MOUND_FOOT, cityOf } from './city.ts';
import { DOCK_BUMP_AT, DOCK_BUMP_R, decorate, type Decor } from './decor.ts';
import { MOUND_H, createTownKit, type Town } from './town.ts';
import type { ThemeId } from './themes.ts';
import {
  GRASS,
  GROUND,
  RINGS,
  SAND_TOP,
  SEGMENTS,
  SHORE,
  groundY,
  hillH,
  ringScale,
  shoreScale,
  shoreY,
} from './shore.ts';
import { CELL, islandsNear, type IslandData } from './gen.ts';
import type { Origin } from './origin.ts';
import { lighthouseOf } from './lighthouse.ts';
import { secretSolids, secretsNear } from './secrets.ts';
import { setLiveIslands, type CityInfo, type IslandInfo } from './query.ts';
import { WORLD_SPAWN, type Point } from './state.ts';

/** Streaming radius around the centre of the boat's cell: skirts reach ~9 r (<= 200 m for plain islands, ~300 m for a city r = 33; the fog hides most of that, ~150 m visibility), so 1.6 cells keep every visible shelf loaded. */
const STREAM_R = CELL * 1.6;

interface Live {
  data: IslandData;
  group: Group;
  decor: Decor;
  town: Town | null;
  cityInfo: CityInfo | null;
}

const PROPS = ['palm-a', 'palm-b', 'rock-a', 'rock-b', 'cliff', 'dock'] as const;
type PropName = (typeof PROPS)[number];
/** Outline width in model units (before the instance scale). */
const OUTLINE: Record<PropName, number> = {
  'palm-a': 0.07,
  'palm-b': 0.07,
  'rock-a': 0.06,
  'rock-b': 0.06,
  cliff: 0.1,
  dock: 0.06,
};
const ROCK_SCALE = 0.7;
/** The dock GLB's deck top is ~1.88 m above its origin: sink it so the deck sits ~35 cm above calm water. */
const DOCK_Y = -1.53;
const _m = new Matrix4(),
  _q = new Quaternion(),
  _p = new Vector3(),
  _s = new Vector3(),
  _up = new Vector3(0, 1, 0);

export interface Islands {
  /** Collision circles (world coordinates) for stepBoat; the array and objects are reused. */
  circles: Circle[];
  /** Spawn/despawn when the boat's cell changed (or `force`); cheap no-op otherwise. */
  update(x: number, z: number, force?: boolean): void;
  /** low: no prop outlines and half the palms. */
  setQuality(q: Quality): void;
  /** 0 = day, 1 = night: lights up the town windows. */
  setNight(f: number): void;
  /** Move every island by the origin (call after the origin changed). */
  reposition(): void;
  /** Change the seed / spawn and rebuild. */
  setWorld(seed: number, spawn: Point): void;
  dispose(): void;
}

/** Faceted lathe of the shore profile: dry sand above the waterline, darker wet sand below (vertex-color multiplier). */
function shoreGeometry(x: number, z: number, r: number): BufferGeometry {
  const pos: number[] = [],
    idx: number[] = [];
  for (const rho of RINGS) {
    for (let k = 0; k < SEGMENTS; k++) {
      const a = (k / SEGMENTS) * Math.PI * 2,
        d = rho * r * ringScale(shoreScale(x, z, a), rho);
      pos.push(Math.cos(a) * d, shoreY(rho), Math.sin(a) * d);
    }
  }
  for (let i = 0; i + 1 < RINGS.length; i++) {
    for (let k = 0; k < SEGMENTS; k++) {
      const k1 = (k + 1) % SEGMENTS,
        a = i * SEGMENTS + k,
        b = (i + 1) * SEGMENTS + k,
        c = i * SEGMENTS + k1,
        e = (i + 1) * SEGMENTS + k1;
      if (i === 0) idx.push(a, e, b);
      else idx.push(a, c, b, c, e, b);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const f = flat(g);
  const p = f.getAttribute('position'),
    col = new Float32Array(p.count * 3);
  for (let v = 0; v < p.count; v += 3) {
    const y = (p.getY(v) + p.getY(v + 1) + p.getY(v + 2)) / 3;
    col.fill(y > 0.02 ? 1 : y > -1.6 ? 0.86 : 0.72, v * 3, v * 3 + 9);
  }
  f.setAttribute('color', new Float32BufferAttribute(col, 3));
  return f;
}

export function createIslands(
  scene: Scene,
  origin: Origin,
  seed: number,
  spawn: Point = WORLD_SPAWN,
  forceTheme: ThemeId | null = null,
): Islands {
  const kit = createTownKit();
  // Shared by every island; never disposed per island.
  // one sand material: per-face grey multiplier (dry / wet) in vertex colors; caustics only act below the waterline
  const sand = toonMat(0xe8d49a, { caus: 1, vertexColors: true }),
    grass = toonMat(0x4f9a5a),
    grass2 = toonMat(0x3f7f4d);
  const shared = new Set<ShaderMaterial>([sand, grass, grass2]);

  const live = new Map<string, Live>();
  const circles: Circle[] = [];
  const infos: IslandInfo[] = [];
  const models = new Map<PropName, LoadedModel>();
  let sets: InstancedSet[] = [];
  const decorRoot = new Group();
  let anchorX = 0,
    anchorZ = 0,
    quality: Quality = 'high';
  scene.add(decorRoot);
  const found: IslandData[] = [];
  let cellX = NaN,
    cellZ = NaN;

  function build({ x, z, r, h, peak2, city }: IslandData, town: Town | null): Group {
    const g = new Group();
    g.add(new Mesh(shoreGeometry(x, z, r), sand));
    const hh = hillH(h);
    // city islands: only a low mound under the landmark, so the town stays in view
    if (city)
      addOutlined(
        g,
        new CylinderGeometry(LANDMARK_R, MOUND_FOOT, MOUND_H + 0.2, 16).translate(
          0,
          SAND_TOP - 0.2 + (MOUND_H + 0.2) / 2,
          0,
        ),
        grass,
        0.3,
      );
    else addOutlined(g, new ConeGeometry(r * GRASS, hh, 7).translate(0, SAND_TOP - 0.2 + hh / 2, 0), grass, 0.4);
    if (peak2 && !city)
      addOutlined(
        g,
        new ConeGeometry(r * SHORE * 0.3, hh * 0.7, 6).translate(
          r * SHORE * 0.3,
          SAND_TOP - 0.2 + hh * 0.35,
          r * SHORE * 0.1,
        ),
        grass2,
        0.4,
      );
    if (town) g.add(town.group);
    g.position.set(x - origin.x, 0, z - origin.z);
    markShadow(g);
    const ground = g.children[0]!;
    g.traverse((o) => {
      if (o !== ground && o.layers.isEnabled(SHADOW_LAYER)) o.layers.enable(LAMP_LAYER);
    }); // hills cast the lamp's shadow; the big ground mesh only receives it
    scene.add(g);
    return g;
  }

  function remove(l: Live): void {
    scene.remove(l.group);
    l.group.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      (o.geometry as BufferGeometry).dispose();
      const m = o.material as ShaderMaterial;
      if (!shared.has(m) && !kit.materials.has(m)) m.dispose(); // outline materials are per mesh
    });
  }

  function refresh(x: number, z: number): void {
    const cx = Math.floor(x / CELL),
      cz = Math.floor(z / CELL);
    islandsNear((cx + 0.5) * CELL, (cz + 0.5) * CELL, STREAM_R, seed, found, spawn);
    const want = new Map<string, IslandData>();
    for (const d of found) want.set(`${d.x},${d.z}`, d);
    for (const [k, l] of live)
      if (!want.has(k)) {
        remove(l);
        live.delete(k);
      }
    for (const [k, d] of want)
      if (!live.has(k)) {
        const decor = decorate(d, seed, forceTheme),
          city = cityOf(d, seed, decor, forceTheme),
          town = city ? kit.create(city, d.x, d.z, quality !== 'low') : null;
        live.set(k, {
          data: d,
          group: build(d, town),
          decor,
          town,
          cityInfo: city && { id: city.id, name: city.name, theme: city.theme },
        });
      }
    let n = 0;
    for (const { data } of live.values()) {
      const c = circles[n] ?? (circles[n] = { x: 0, z: 0, r: 0 });
      c.x = data.x;
      c.z = data.z;
      c.r = data.r * GROUND;
      n++;
    }
    for (const { decor } of live.values()) {
      const dk = decor.dock;
      if (!dk) continue;
      const dx = Math.sin(dk.yaw),
        dz = Math.cos(dk.yaw);
      for (const along of DOCK_BUMP_AT) {
        // a row of circles along the planks
        const c = circles[n] ?? (circles[n] = { x: 0, z: 0, r: 0 });
        c.x = dk.x + dx * along;
        c.z = dk.z + dz * along;
        c.r = DOCK_BUMP_R;
        n++;
      }
    }
    for (const { data, decor } of live.values()) {
      const lh = lighthouseOf(data, seed, decor); // the tower is solid even where the headland reaches the water
      if (!lh) continue;
      const c = circles[n] ?? (circles[n] = { x: 0, z: 0, r: 0 });
      c.x = lh.x;
      c.z = lh.z;
      c.r = lh.radius + 0.6;
      n++;
    }
    // hidden spots (wreck hull, arch pillars, cove islet) are solid too
    for (const sp of secretsNear((cx + 0.5) * CELL, (cz + 0.5) * CELL, STREAM_R, seed, [], forceTheme))
      for (const q of secretSolids(sp)) {
        const c = circles[n] ?? (circles[n] = { x: 0, z: 0, r: 0 });
        c.x = q.x;
        c.z = q.z;
        c.r = q.r;
        n++;
      }
    circles.length = n;
    infos.length = 0;
    for (const { data, decor, cityInfo } of live.values()) {
      let tx = data.x,
        tz = data.z;
      if (decor.palms.length) {
        tx = tz = 0;
        for (const p of decor.palms) {
          tx += p.x;
          tz += p.z;
        }
        tx /= decor.palms.length;
        tz /= decor.palms.length;
      }
      const info: IslandInfo = { x: data.x, z: data.z, r: data.r, hasTrees: decor.hasTrees, treesX: tx, treesZ: tz };
      if (cityInfo) info.city = cityInfo;
      infos.push(info);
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
    anchorX = origin.x;
    anchorZ = origin.z;
    decorRoot.position.set(0, 0, 0);
    const lists = new Map<PropName, number[]>(PROPS.map((n) => [n, []]));
    const push = (n: PropName, x: number, y: number, z: number, yaw: number, sc: number): void => {
      lists.get(n)!.push(x - anchorX, y, z - anchorZ, yaw, sc);
    };
    const keep = quality === 'low' ? 2 : 1; // low: every other palm
    for (const { data, decor } of live.values()) {
      decor.palms.forEach((p, i) => {
        if (i % keep === 0)
          push(p.variant ? 'palm-b' : 'palm-a', p.x, groundY(data.x, data.z, data.r, p.x, p.z), p.z, p.yaw, p.scale);
      });
      for (const p of decor.rocks) push(p.variant ? 'rock-b' : 'rock-a', p.x, p.y, p.z, p.yaw, p.scale * ROCK_SCALE);
      if (decor.cliff) push('cliff', decor.cliff.x, 0.2, decor.cliff.z, decor.cliff.yaw, decor.cliff.scale);
      if (decor.dock) push('dock', decor.dock.x, DOCK_Y, decor.dock.z, decor.dock.yaw, 1);
    }
    for (const n of PROPS) {
      const l = lists.get(n)!,
        count = l.length / 5;
      if (!count) continue;
      const set = createInstanced(models.get(n)!, count, { outline: quality === 'low' ? 0 : OUTLINE[n] });
      for (let i = 0; i < count; i++) {
        const o = i * 5;
        _q.setFromAxisAngle(_up, l[o + 3]!);
        _m.compose(_p.set(l[o]!, l[o + 1]!, l[o + 2]!), _q, _s.setScalar(l[o + 4]!));
        set.set(i, _m, (Math.abs(l[o]!) * 0.37 + Math.abs(l[o + 2]!) * 0.71) % 6.28);
      }
      set.commit();
      markShadow(set.root, true);
      decorRoot.add(set.root);
      sets.push(set);
    }
  }

  for (const n of PROPS) {
    loadModel(catalog.models[n]!.url)
      .then((m) => {
        models.set(n, m);
        rebuildDecor();
      })
      .catch((e: unknown) => console.warn('decor model', n, e));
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
      const cx = Math.floor(x / CELL),
        cz = Math.floor(z / CELL);
      if (!force && cx === cellX && cz === cellZ) return;
      cellX = cx;
      cellZ = cz;
      refresh(x, z);
    },
    setQuality(q) {
      if (q === quality) return;
      quality = q;
      for (const { town } of live.values()) if (town) kit.setOutline(town, q !== 'low');
      rebuildDecor();
    },
    setNight: (f) => kit.setNight(f),
    reposition() {
      decorRoot.position.set(anchorX - origin.x, 0, anchorZ - origin.z);
      for (const { data, group } of live.values()) group.position.set(data.x - origin.x, 0, data.z - origin.z);
    },
    setWorld(s, sp) {
      clear();
      seed = s;
      spawn = sp;
    },
    dispose() {
      clear();
      scene.remove(decorRoot);
      for (const m of shared) m.dispose();
      kit.dispose();
    },
  };
}
