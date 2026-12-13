// Paper lanterns floating on the sea. Released from a dock at night (once per in-game night); each drifts on a closed-form path
// (drift.ts), so every client sees the same one. Near lanterns are instanced cel-shaded meshes bobbing on the waves; every
// lantern also has an additive glow sprite that reads from far at night. Not on the map. All pools are built once.
import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Euler,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type Camera,
  type Scene,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { MASK_LAYER } from '../boat/model.ts';
import { waveHeight } from '../ocean/waves.ts';
import { additive, quad } from '../render/beacons.ts';
import { flat, outlineMat, toonMat } from '../render/toon.ts';
import { dockTip, DOCK_RANGE, DOCK_SPEED } from '../requests/dock.ts';
import { el } from '../ui/shell.ts';
import { G } from '../uniforms.ts';
import { WORLD_EPOCH_MS } from '../world/clock.ts';
import { WORLD_SEED } from '../world/state.ts';
import type { NearestCity } from '../world/query.ts';
import type { ThemeId } from '../world/themes.ts';
import { lanternPos, nightOf, type LanternPos } from './drift.ts';
import { lanternLabel } from './text.ts';
import { loadLanterns, saveLanterns, OWN_CAP, type Lantern } from './store.ts';
import { mergeLanterns } from '../net/sharedlanterns.ts';
import './lanterns.css';

export const LANTERN_PROMPT = 'lantern';
const MESH_MAX = 64, // instanced meshes: the nearest ones
  GLOW_MAX = 512, // glow sprites: the nearest ones (own + remote + debug can be more)
  LIST_MAX = 4096,
  /** Far lanterns move ~0.2 m/s at most: their position is recomputed this often (s); near ones every frame. */
  COARSE_S = 20,
  NEAR_KEEP = 600,
  DEMO_MAX = 96,
  NEAR_R = 450, // lantern meshes up to here; the glow sprite alone beyond
  GLOW_R = 3200,
  LABEL_R = 25,
  SCALE = 2.2, // a real lantern is ~30 cm; this one has to be readable from a boat
  DROP_S = 1.3,
  SIDE = 3.2; // metres off the boat's starboard side

const GLOW_V = /* glsl */ `
attribute vec4 aPA; uniform vec2 uRes; uniform float uS0, uPx;
varying vec2 vP; varying float vD, vA;
void main(){
  vec3 pos = aPA.xyz;
  vD = length(pos - cameraPosition); vA = aPA.w;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vP = position.xy;
  float size = max(uS0, vD * uPx * 1.1547 / uRes.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(pos + (right * position.x + up * position.y) * size, 1.0);
}`;
const GLOW_F = /* glsl */ `
uniform vec3 uColor, uFogColor; uniform float uFogDens, uFogMul;
varying vec2 vP; varying float vD, vA;
void main(){
  float r = length(vP);
  if (r > 1.0 || vA < 0.003) discard;
  float core = exp(-r * r * 40.0), halo = pow(1.0 - r, 3.0) * 0.55;
  float f = 1.0 - exp(-pow(vD * uFogDens * uFogMul, 2.0));
  vec3 c = mix(uColor, vec3(1.0), core * 0.45) * (core * 3.0 + halo * 1.3) * vA;
  gl_FragColor = vec4(c * (1.0 - f), 1.0);
}`;

export interface LanternBoat {
  x: number;
  z: number;
  yaw: number;
  speed: number;
}
export interface LanternDeps {
  getSeed(): number;
  force: ThemeId | null;
  persist(): boolean;
  showPrompt(id: string, label: string): void;
  hidePrompt(id: string): void;
  /** A delivery prompt or letter is up: deliveries win the prompt slot. */
  deliveryBusy(): boolean;
  /** Our prompt went away: let the dock's request prompt back in (it shares the one prompt slot). */
  restorePrompt(): void;
  /** ?debug&lanterns=<n>: scatter this many demo lanterns around the boat (never saved). */
  demo: number;
  /** S25: a lantern was released from this city's dock (the caller queues it for the server when it may). */
  onRelease(l: Lantern, cityId: string): void;
  /** ?debug&lanternrelease: release one as soon as the prompt would show. */
  autoRelease: boolean;
}
export interface Lanterns {
  update(
    T: number,
    boat: LanternBoat,
    ox: number,
    oz: number,
    worldSec: number,
    night: boolean,
    lamp: number,
    playing: boolean,
    dock: NearestCity | null,
    camera: Camera,
  ): void;
  /** The dock prompt was used. */
  use(): void;
  /** S25: other players' lanterns (replaces the previous list; `by` is their name). */
  setRemote(list: readonly Lantern[]): void;
  /** S25: the server's time and seed for our own lantern; the position eases from the local one to the shared one. */
  ack(id: string, releasedAtMs: number, seed: number): void;
  dispose(): void;
}

const _m = new Matrix4(),
  _q = new Quaternion(),
  _e = new Euler(),
  _p = new Vector3(),
  _s = new Vector3(),
  _pos: LanternPos = { x: 0, z: 0, fade: 0 };
const smooth = (t: number): number => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};
const hash01 = (s: number): number => ((Math.imul(s | 0, 0x9e3779b1) >>> 0) % 65536) / 65536;

export function createLanterns(scene: Scene, deps: LanternDeps): Lanterns {
  let save = deps.demo > 0 ? { lanterns: [] as Lantern[], night: -1 } : loadLanterns();
  let remote: readonly Lantern[] = [];
  const all: Lantern[] = [];
  // per-lantern position cache (parallel to `all`, sized in rebuild) and the nearest-first selection
  let cX = new Float64Array(0),
    cZ = new Float64Array(0),
    cF = new Float64Array(0),
    cT = new Float64Array(0),
    cD = new Float64Array(0);
  const sel = new Uint16Array(GLOW_MAX),
    selD = new Float64Array(GLOW_MAX);
  let dirty = true;
  const rebuild = (): void => {
    // own lanterns belong to the shared sea only: a dev seed has different islands
    const merged = mergeLanterns(deps.getSeed() === WORLD_SEED ? save.lanterns : [], remote, LIST_MAX);
    all.length = 0;
    for (const l of merged) all.push(l);
    cX = new Float64Array(all.length);
    cZ = new Float64Array(all.length);
    cF = new Float64Array(all.length);
    cT = new Float64Array(all.length).fill(-Infinity);
    cD = new Float64Array(all.length).fill(Infinity);
    dirty = false;
    labelFor = -1;
  };

  // --- meshes --------------------------------------------------------------------------------------------------
  const paperGeo = flat(new CylinderGeometry(0.2, 0.16, 0.4, 8));
  const woodGeo = flat(
    mergeGeometries([
      new CylinderGeometry(0.19, 0.19, 0.05, 8).translate(0, -0.225, 0),
      new CylinderGeometry(0.11, 0.2, 0.05, 8).translate(0, 0.225, 0),
    ])!,
  );
  let og: BufferGeometry = paperGeo.clone();
  og.deleteAttribute('normal');
  og.deleteAttribute('uv');
  og = mergeVertices(og, 1e-3);
  og.computeVertexNormals();
  const paperMat = toonMat(0xffe7bd, { emissive: 0x000000 }),
    woodMat = toonMat(0x6a4a30),
    inkMat = outlineMat(0.012, paperMat.uniforms['uFogMul']!);
  const paper = new InstancedMesh(paperGeo, paperMat, MESH_MAX),
    wood = new InstancedMesh(woodGeo, woodMat, MESH_MAX),
    ink = new InstancedMesh(og, inkMat, MESH_MAX);
  ink.instanceMatrix = paper.instanceMatrix; // one matrix buffer for paper, wood and outline
  wood.instanceMatrix = paper.instanceMatrix;
  for (const m of [paper, wood, ink]) {
    m.frustumCulled = false;
    m.count = 0;
    scene.add(m);
  }

  const glowGeo = new InstancedBufferGeometry();
  glowGeo.index = quad().index;
  glowGeo.setAttribute('position', quad().getAttribute('position'));
  const pa = new Float32Array(GLOW_MAX * 4),
    paAttr = new InstancedBufferAttribute(pa, 4);
  glowGeo.setAttribute('aPA', paAttr);
  glowGeo.instanceCount = 0;
  const glowMat = additive(GLOW_V, GLOW_F, {
    uRes: G.uRes,
    uColor: { value: new Color(1, 0.62, 0.26) },
    uS0: { value: 0.9 },
    uPx: { value: 5 },
    uFogMul: { value: 0.22 },
  });
  const glow = new Mesh(glowGeo, glowMat);
  glow.layers.set(MASK_LAYER); // additive sprites stay out of the under-water pass
  glow.frustumCulled = false;
  scene.add(glow);

  // --- label ---------------------------------------------------------------------------------------------------
  const label = el('p', 'ln-label');
  label.setAttribute('aria-hidden', 'true');
  document.body.appendChild(label);
  let labelOn = false,
    labelX = -1,
    labelY = -1,
    labelMinute = -1,
    labelFor = -1;

  // --- release ---------------------------------------------------------------------------------------------------
  let autoDone = false,
    canRelease = false,
    prompted = false,
    lastBoat: LanternBoat = { x: 0, z: 0, yaw: 0, speed: 0 },
    lastDock: NearestCity | null = null,
    lastWorldSec = 0;
  const release = (): void => {
    const d = lastDock;
    if (!canRelease || !d) return;
    const b = lastBoat,
      night = nightOf(lastWorldSec);
    const lantern: Lantern = {
      id: Math.floor(Math.random() * 2 ** 32).toString(36) + Date.now().toString(36),
      x: b.x - Math.cos(b.yaw) * SIDE,
      z: b.z + Math.sin(b.yaw) * SIDE,
      heading: Math.atan2(b.x - d.x, b.z - d.z),
      releasedAtMs: WORLD_EPOCH_MS + lastWorldSec * 1000,
      seed: Math.floor(Math.random() * 2 ** 31),
      by: null,
    };
    save = { lanterns: [...save.lanterns, lantern].slice(-OWN_CAP), night };
    dirty = true;
    if (deps.persist() && deps.demo === 0) saveLanterns(save);
    if (deps.demo === 0) deps.onRelease(lantern, d.id);
  };
  // Ack: swap in the server's time and seed, and ease the jump away: the old-minus-new offset shrinks to 0 over EASE_S.
  const ease = new Map<string, { dx: number; dz: number; t0: number }>();
  const EASE_S = 8;
  const _a: LanternPos = { x: 0, z: 0, fade: 0 };

  // Demo: positions are chosen first, then the release point is backed out of the drift so they end up there now.
  let demoDone = deps.demo <= 0;
  function spawnDemo(boat: LanternBoat, worldSec: number): void {
    demoDone = true;
    const out: Lantern[] = [],
      nowMs = WORLD_EPOCH_MS + worldSec * 1000;
    const fx = -Math.sin(boat.yaw),
      fz = -Math.cos(boat.yaw);
    for (let i = 0; i < Math.min(deps.demo, DEMO_MAX); i++) {
      const r = hash01(i * 7 + 1),
        a = Math.atan2(fx, fz) + (hash01(i * 13 + 5) - 0.5) * 2.2; // mostly ahead, where the camera looks
      // lantern 0 and 1 float beside the bow; the rest are scattered, with a third far away
      const dist = i === 0 ? 9 : i === 1 ? 17 : i % 3 === 2 ? 600 + 1200 * r : 30 + 340 * r;
      const tx = boat.x + (i < 2 ? fx * dist + (i === 0 ? 4 : -5) * fz : Math.sin(a) * dist),
        tz = boat.z + (i < 2 ? fz * dist - (i === 0 ? 4 : -5) * fx : Math.cos(a) * dist);
      const l: Lantern = {
        id: `demo${i}`,
        x: 0,
        z: 0,
        heading: hash01(i * 3 + 2) * Math.PI * 2,
        releasedAtMs: nowMs - (i === 0 ? 5 * 3600e3 : i === 1 ? 26 * 60e3 : (1 + 40 * hash01(i * 11)) * 3600e3),
        seed: i * 7919 + 3,
        by: i === 0 ? null : i === 1 ? 'Marlo' : null,
      };
      lanternPos(l, worldSec, _pos);
      l.x = tx - _pos.x;
      l.z = tz - _pos.z;
      out.push(l);
    }
    save = { lanterns: out, night: -1 };
    dirty = true;
  }

  return {
    ack(id, releasedAtMs, seed) {
      const l = save.lanterns.find((o) => o.id === id);
      if (!l || (l.releasedAtMs === releasedAtMs && l.seed === seed)) return;
      const ws = lastWorldSec;
      lanternPos(l, ws, _a, deps.getSeed());
      const ox0 = _a.x,
        oz0 = _a.z;
      l.releasedAtMs = releasedAtMs;
      l.seed = seed;
      lanternPos(l, ws, _a, deps.getSeed());
      ease.set(id, { dx: ox0 - _a.x, dz: oz0 - _a.z, t0: ws });
      if (deps.persist() && deps.demo === 0) saveLanterns(save);
      dirty = true; // caches rebuilt: positions recomputed
    },
    setRemote(list) {
      remote = list;
      dirty = true;
    },
    use: release,
    update(T, boat, ox, oz, worldSec, night, lamp, playing, dock, camera) {
      lastBoat = boat;
      lastDock = dock;
      lastWorldSec = worldSec;
      if (!demoDone) spawnDemo(boat, worldSec);
      if (dirty) rebuild();

      // dock prompt: at night, tied up at a dock, once per in-game night
      const tip = dock && night ? dockTip(dock.id, deps.getSeed(), deps.force) : null;
      canRelease =
        playing &&
        !deps.deliveryBusy() &&
        tip !== null &&
        save.night !== nightOf(worldSec) &&
        Math.hypot(boat.x - tip.x, boat.z - tip.z) <= DOCK_RANGE &&
        Math.abs(boat.speed) <= DOCK_SPEED;
      if (canRelease && deps.autoRelease && !autoDone) {
        autoDone = true;
        release();
        canRelease = false;
      }
      if (canRelease !== prompted) {
        prompted = canRelease;
        if (canRelease) deps.showPrompt(LANTERN_PROMPT, 'Release a lantern');
        else {
          deps.hidePrompt(LANTERN_PROMPT);
          deps.restorePrompt();
        }
      }

      // lamp: 1 at night; the paper keeps a faint warmth by day
      const glowK = 0.12 + 0.88 * lamp;
      (paperMat.uniforms['uEmissive']!.value as Color).setRGB(0.95, 0.5, 0.17).multiplyScalar(0.22 + 0.78 * lamp);

      const seed = deps.getSeed();
      // 1. positions (cached; near ones live) and the nearest GLOW_MAX of the visible ones, sorted by distance
      let nSel = 0;
      for (let i = 0; i < all.length; i++) {
        if (worldSec - cT[i]! >= COARSE_S || cD[i]! < NEAR_KEEP) {
          lanternPos(all[i]!, worldSec, _pos, seed);
          const e = ease.size > 0 ? ease.get(all[i]!.id) : undefined;
          let live = false; // easing toward the server's position: recomputed every frame until done
          if (e) {
            const k = 1 - (worldSec - e.t0) / EASE_S;
            if (k <= 0) ease.delete(all[i]!.id);
            else {
              _pos.x += e.dx * k;
              _pos.z += e.dz * k;
              live = true;
            }
          }
          cT[i] = live ? -Infinity : worldSec;
          cX[i] = _pos.x;
          cZ[i] = _pos.z;
          cF[i] = _pos.fade;
        }
        const d = (cD[i] = Math.hypot(cX[i]! - boat.x, cZ[i]! - boat.z));
        if (cF[i]! <= 0 || d > GLOW_R || (nSel === GLOW_MAX && d >= selD[nSel - 1]!)) continue;
        let j = nSel < GLOW_MAX ? nSel++ : GLOW_MAX - 1;
        while (j > 0 && selD[j - 1]! > d) {
          sel[j] = sel[j - 1]!;
          selD[j] = selD[j - 1]!;
          j--;
        }
        sel[j] = i;
        selD[j] = d;
      }
      // 2. draw them
      let nMesh = 0,
        best = LABEL_R,
        bestI = -1,
        bx = 0,
        by_ = 0,
        bz = 0;
      for (let n = 0; n < nSel; n++) {
        const i = sel[n]!,
          l = all[i]!,
          d = selD[n]!,
          lx = cX[i]! - ox,
          lz = cZ[i]! - oz,
          age = worldSec - (l.releasedAtMs - WORLD_EPOCH_MS) / 1000,
          ph = hash01(l.seed) * 6.28;
        let y = 0.12 * SCALE * 0.5;
        if (d < NEAR_R && nMesh < MESH_MAX) {
          y += waveHeight(cX[i]!, cZ[i]!, T);
          const u = Math.min(1, age / DROP_S);
          y += 1.4 * (1 - u) * (1 - u); // placed from the boat: it settles onto the water
          y += Math.sin(T * 1.2 + ph) * 0.03;
          _e.set(Math.sin(T * 0.9 + ph) * 0.07, ph + T * 0.05, Math.cos(T * 0.7 + ph * 2) * 0.07);
          const sc = SCALE * (0.4 + 0.6 * smooth(cF[i]! * 3));
          _m.compose(_p.set(lx, y, lz), _q.setFromEuler(_e), _s.setScalar(sc));
          paper.setMatrixAt(nMesh++, _m);
        }
        const flick = 0.82 + 0.1 * Math.sin(T * 5.1 + ph) + 0.08 * Math.sin(T * 8.7 + ph * 3);
        const o = n * 4;
        pa[o] = lx;
        pa[o + 1] = y + 0.5 + 0.0025 * d; // a little above the swell so far sprites are not clipped by the water
        pa[o + 2] = lz;
        pa[o + 3] = glowK * flick * cF[i]!;
        if (d < best) {
          best = d;
          bestI = i;
          bx = lx;
          by_ = y;
          bz = lz;
        }
      }
      paper.count = wood.count = ink.count = nMesh;
      paper.instanceMatrix.needsUpdate = true;
      glowGeo.instanceCount = nSel;
      paAttr.needsUpdate = true;

      // label over the nearest lantern within LABEL_R
      let on = false;
      if (bestI >= 0 && playing) {
        const l = all[bestI]!;
        const ageS = worldSec - (l.releasedAtMs - WORLD_EPOCH_MS) / 1000,
          minute = Math.floor(ageS / 60);
        if (labelFor !== bestI || labelMinute !== minute) {
          labelFor = bestI;
          labelMinute = minute;
          label.textContent = lanternLabel(l.by, ageS);
        }
        _p.set(bx, by_ + 1.1, bz).project(camera);
        if (_p.z < 1 && Math.abs(_p.x) < 1.1 && Math.abs(_p.y) < 1.1) {
          on = true;
          const sx = Math.round(((_p.x + 1) / 2) * innerWidth),
            sy = Math.round(((1 - _p.y) / 2) * innerHeight);
          if (sx !== labelX || sy !== labelY) {
            labelX = sx;
            labelY = sy;
            label.style.transform = `translate(calc(${sx}px - 50%), calc(${sy}px - 100%))`;
          }
        }
      } else labelFor = -1;
      if (on !== labelOn) {
        labelOn = on;
        label.classList.toggle('on', on);
      }
    },
    dispose() {
      for (const m of [paper, wood, ink]) {
        m.removeFromParent();
        m.dispose();
      }
      glow.removeFromParent();
      for (const g of [paperGeo, woodGeo, og, glowGeo]) g.dispose();
      for (const m of [paperMat, woodMat, inkMat, glowMat]) m.dispose();
      label.remove();
    },
  };
}
