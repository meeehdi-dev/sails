// Lighthouse rendering: near tower models (fixed pool) with a lantern that follows `lightAt`, far glow sprites + slowly
// rotating beams within ~3 km (fixed pool, rebuilt when the boat changes cell), and dim cairn / buoy lamps for plain
// islands (near range only). Glow and beams fog much less than geometry, and brighten in mist, so they read through it.
// Everything is a pool built once: update() allocates nothing.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  ShaderMaterial,
  Vector3,
  type Scene,
} from 'three';
import { addOutlined, markShadow, toonMat } from './toon.ts';
import { MASK_LAYER } from '../boat/model.ts';
import { G } from '../uniforms.ts';
import { cityById } from '../world/atlas.ts';
import { CELL, islandsNear, type IslandData } from '../world/gen.ts';
import { LIGHTHOUSE_H, lightAt, lighthousesNear, type Beacon, type LightColor } from '../world/lighthouse.ts';
import { hash3 } from '../world/rng.ts';
import { SAND_TOP, SHORE, groundY } from '../world/shore.ts';
import { liveIslands } from '../world/query.ts';
import { WORLD_SPAWN } from '../world/state.ts';
import { THEMES, type ThemeId } from '../world/themes.ts';

const FAR_POOL = 24,
  TOWERS = 6,
  DIM_POOL = 8,
  /** Visual range (m): the camera far plane is 3000. */
  FAR_R = 2900,
  /** Beacons are collected a bit wider than FAR_R so a cell change never pops one in. */
  COLLECT_R = FAR_R + CELL / 2,
  TOWER_R = 700,
  DIM_R = 650,
  BEAM_LEN = 320,
  BEAM_TILT = -0.03, // a couple of degrees down
  BEAM_SPIN = 0.38; // rad/s: one turn in ~16 s

const COLORS: Record<LightColor, readonly [number, number, number]> = {
  white: [1, 0.92, 0.72],
  red: [1, 0.3, 0.22],
  green: [0.35, 1, 0.55],
};

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// --- shaders --------------------------------------------------------------------------------------------------------

const GLOW_V = /* glsl */ `
uniform vec3 uPos; uniform vec2 uRes; uniform float uS0, uS1, uPx;
varying vec2 vP; varying float vD;
void main(){
  vD = length(uPos - cameraPosition);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vP = position.xy;
  // never smaller than uPx pixels (half-size): 2 tan(fov/2) = 1.1547 for the 60 degree camera
  float size = max(uS0 + uS1 * vD, vD * uPx * 1.1547 / uRes.y);
  vec3 w = uPos + (right * position.x + up * position.y) * size;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;
const GLOW_F = /* glsl */ `
uniform vec3 uColor, uFogColor; uniform float uA, uFogDens, uFogMul;
varying vec2 vP; varying float vD;
void main(){
  float r = length(vP);
  if (r > 1.0 || uA < 0.003) discard;
  float core = exp(-r * r * 45.0), halo = pow(1.0 - r, 2.5) * 0.8;
  float f = 1.0 - exp(-pow(vD * uFogDens * uFogMul, 2.0));
  vec3 c = mix(uColor, vec3(1.0), core * 0.35) * (core * 2.0 + halo) * uA;
  gl_FragColor = vec4(c * (1.0 - f), 1.0);
}`;
// Beam: a soft horizontal cone. A ribbon around its (near-horizontal) axis that faces the camera: x across -1..1, y along 0..1.
const BEAM_V = /* glsl */ `
uniform vec3 uPos, uDir; uniform float uLen, uW0, uW1;
varying vec2 vP; varying float vD;
void main(){
  vec3 c = uPos + uDir * (position.y * uLen);
  vec3 view = c - cameraPosition;
  vec3 sx = cross(uDir, view);
  vec3 side = dot(sx, sx) < 1e-6 ? vec3(0.0, 1.0, 0.0) : normalize(sx);
  vP = position.xy; vD = length(view);
  vec3 w = c + side * position.x * (uW0 + uW1 * position.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;
const BEAM_F = /* glsl */ `
uniform vec3 uColor; uniform float uA, uFogDens, uFogMul;
varying vec2 vP; varying float vD;
void main(){
  float across = 1.0 - abs(vP.x);
  across = across * across * (3.0 - 2.0 * across); // soft edges, no hard rim
  float along = (1.0 - smoothstep(0.1, 1.0, vP.y)) * smoothstep(0.0, 0.08, vP.y) * smoothstep(6.0, 40.0, vD);
  float f = 1.0 - exp(-pow(vD * uFogDens * uFogMul, 2.0));
  gl_FragColor = vec4(uColor * (across * along * uA * (1.0 - f)), 1.0);
}`;

export const quad = (): BufferGeometry => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 1, 3, 2]);
  return g;
};
// beam ribbon: x -1..1, y 0..1 (position.xy are read by the shader as-is)
const ribbon = (): BufferGeometry => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 1, 3, 2]);
  return g;
};

export const additive = (
  vertexShader: string,
  fragmentShader: string,
  uniforms: ShaderMaterial['uniforms'],
): ShaderMaterial =>
  new ShaderMaterial({
    uniforms: { uFogColor: G.uFogColor, uFogDens: G.uFogDens, ...uniforms },
    vertexShader,
    fragmentShader,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
  });

// --- tower model -----------------------------------------------------------------------------------------------------

interface Tower {
  group: Group;
  /** Far slot index using it, or -1. */
  owner: number;
  stripe: ShaderMaterial;
  roof: ShaderMaterial;
  glass: ShaderMaterial;
}

const BANDS = 5,
  T_TOP = 22,
  T_BOT = 1,
  R_BOT = 3.4,
  R_TOP = 2.2;

export interface Beacons {
  /** Call every frame (after the floating origin moved). `night` 0..1 (lampFade), `mist` 0..1. */
  update(dt: number, x: number, z: number, worldSec: number, night: number, mist: number, ox: number, oz: number): void;
  /** Change the seed (rebuilds on the next update). */
  setSeed(seed: number): void;
  /** Nearest lighthouse in range as of the last update (local coords), for the foghorn; `beacon` null when none. */
  readonly horn: { beacon: Beacon | null; x: number; z: number; dist: number };
  dispose(): void;
}

function makeTower(wall: ShaderMaterial, dark: ShaderMaterial): Tower {
  const stripe = toonMat(0xc8483c),
    roof = toonMat(0x3a3a44),
    glass = toonMat(0xe8f0e0);
  const group = new Group(),
    bandH = (T_TOP - T_BOT) / BANDS,
    rAt = (y: number): number => R_BOT + ((y - T_BOT) / (T_TOP - T_BOT)) * (R_TOP - R_BOT);
  for (let i = 0; i < BANDS; i++) {
    const y0 = T_BOT + i * bandH;
    addOutlined(
      group,
      new CylinderGeometry(rAt(y0 + bandH), rAt(y0), bandH, 14).translate(0, y0 + bandH / 2, 0),
      i % 2 ? stripe : wall,
      0.1,
    );
  }
  addOutlined(group, new CylinderGeometry(3.9, 4.4, 1.9, 14).translate(0, -0.1, 0), dark, 0.1);
  addOutlined(group, new CylinderGeometry(3.3, 2.6, 0.5, 14).translate(0, T_TOP + 0.25, 0), dark, 0.08);
  addOutlined(group, new CylinderGeometry(1.5, 1.5, 3, 10).translate(0, LIGHTHOUSE_H, 0), glass, 0.06);
  addOutlined(group, new ConeGeometry(2.2, 2.6, 10).translate(0, LIGHTHOUSE_H + 2.8, 0), roof, 0.1);
  addOutlined(group, new CylinderGeometry(0.2, 0.2, 0.7, 6).translate(0, LIGHTHOUSE_H + 4.4, 0), dark, 0.05);
  markShadow(group);
  group.visible = false;
  return { group, owner: -1, stripe, roof, glass };
}

export function createBeacons(scene: Scene, seed: number, forceTheme: ThemeId | null = null): Beacons {
  const root = new Group();
  scene.add(root);
  const wall = toonMat(0xf1ebdd),
    dark = toonMat(0x3a3a44);
  const towers: Tower[] = [];
  for (let i = 0; i < TOWERS; i++) {
    const t = makeTower(wall, dark);
    root.add(t.group);
    towers.push(t);
  }

  // ---- lamps: glow + two beams per far slot; glow only for dim lamps
  const glowGeo = quad(),
    beamGeo = ribbon();
  interface Lamp {
    glow: Mesh;
    pos: Vector3;
    col: Color;
    a: { value: number };
    s0: { value: number };
    s1: { value: number };
  }
  /** Glow and beams fog less than geometry, but only at night (by day they fog exactly like it). */
  const glowFog = { value: 1 };
  const makeGlow = (px: number): Lamp => {
    const pos = new Vector3(),
      col = new Color(),
      a = { value: 0 },
      s0 = { value: 4 },
      s1 = { value: 0.01 };
    const m = additive(GLOW_V, GLOW_F, {
      uPos: { value: pos },
      uColor: { value: col },
      uA: a,
      uS0: s0,
      uS1: s1,
      uFogMul: glowFog,
      uRes: G.uRes,
      uPx: { value: px },
    });
    const glow = new Mesh(glowGeo, m);
    glow.layers.set(MASK_LAYER); // additive sprites stay out of the under-water pass
    glow.frustumCulled = false;
    glow.visible = false;
    root.add(glow);
    return { glow, pos, col, a, s0, s1 };
  };
  interface FarSlot extends Lamp {
    beams: [Mesh, Mesh];
    dirs: [Vector3, Vector3];
    beamA: { value: number };
    beacon: Beacon | null;
    tower: number;
    level: number;
  }
  const far: FarSlot[] = [];
  for (let i = 0; i < FAR_POOL; i++) {
    const lamp = makeGlow(24),
      beamA = { value: 0 },
      dirs: [Vector3, Vector3] = [new Vector3(1, 0, 0), new Vector3(-1, 0, 0)];
    const mk = (d: Vector3): Mesh => {
      const m = additive(BEAM_V, BEAM_F, {
        uPos: { value: lamp.pos },
        uDir: { value: d },
        uColor: { value: lamp.col },
        uA: beamA,
        uLen: { value: BEAM_LEN },
        uW0: { value: 3 },
        uW1: { value: 26 },
        uFogMul: glowFog,
      });
      const b = new Mesh(beamGeo, m);
      b.layers.set(MASK_LAYER);
      b.frustumCulled = false;
      b.visible = false;
      root.add(b);
      return b;
    };
    far.push({ ...lamp, beams: [mk(dirs[0]), mk(dirs[1])], dirs, beamA, beacon: null, tower: -1, level: 0 });
  }
  interface DimSlot extends Lamp {
    x: number;
    y: number;
    z: number;
    kind: 0 | 1 | 2;
    seed: number;
    live: boolean;
  }
  const dim: DimSlot[] = [];
  for (let i = 0; i < DIM_POOL; i++) dim.push({ ...makeGlow(7), x: 0, y: 0, z: 0, kind: 0, seed: 0, live: false });

  // ---- rebuild on cell change
  const found: IslandData[] = [],
    scratch: Beacon[] = [];
  const horn = { beacon: null as Beacon | null, x: 0, z: 0, dist: 0 };
  let cellX = NaN,
    cellZ = NaN,
    dirty = true,
    fresh = true;

  function rebuild(x: number, z: number): void {
    lighthousesNear(x, z, COLLECT_R, seed, scratch, forceTheme);
    scratch.sort((p, q) => Math.hypot(p.x - x, p.z - z) - Math.hypot(q.x - x, q.z - z));
    for (let i = 0; i < FAR_POOL; i++) {
      const s = far[i]!,
        b = scratch[i] ?? null;
      s.beacon = b;
      s.tower = -1;
      s.level = 0;
      if (!b) continue;
      const c = COLORS[b.char.color];
      s.col.setRGB(c[0], c[1], c[2]);
    }
    for (const t of towers) {
      t.owner = -1;
      t.group.visible = false;
    }
    // plain islands: some get a dim cairn lamp (on land) or a buoy (at sea)
    islandsNear(x, z, DIM_R + 300, seed, found, WORLD_SPAWN);
    let n = 0;
    found.sort((p, q) => Math.hypot(p.x - x, p.z - z) - Math.hypot(q.x - x, q.z - z));
    for (const d of found) {
      if (d.city || n >= DIM_POOL) continue;
      const h = hash3(Math.round(d.x), Math.round(d.z), 0x11a9) / 4294967296;
      if (h > 0.6) continue;
      const s = dim[n++]!,
        R = d.r * SHORE,
        cairn = d.rock,
        a = d.rockAng + (cairn ? 0 : Math.PI * 0.5);
      s.x = d.x + Math.cos(a) * R * (cairn ? 0.62 : 1.32);
      s.z = d.z + Math.sin(a) * R * (cairn ? 0.62 : 1.32);
      s.y = cairn ? Math.max(SAND_TOP * 0.5, groundY(d.x, d.z, d.r, s.x, s.z)) + 1.3 : 0.9;
      s.kind = cairn ? 0 : h < 0.3 ? 1 : 2;
      s.seed = h * 100;
      s.live = true;
      if (cairn) s.col.setRGB(1, 0.72, 0.38);
      else if (s.kind === 1) s.col.setRGB(1, 0.3, 0.22);
      else s.col.setRGB(0.35, 1, 0.55);
    }
    for (; n < DIM_POOL; n++) dim[n]!.live = false;
    fresh = true;
  }

  function release(s: FarSlot): void {
    const t = towers[s.tower]!;
    t.owner = -1;
    t.group.visible = false;
    s.tower = -1;
  }
  function loaded(id: string): boolean {
    const l = liveIslands();
    for (let i = 0; i < l.length; i++) if (l[i]!.city?.id === id) return true;
    return false;
  }
  function claim(s: FarSlot, i: number): void {
    const ti = towers.findIndex((t) => t.owner < 0);
    if (ti < 0 || !s.beacon || !loaded(s.beacon.id)) return; // a tower needs its island, else it floats in open sea
    const t = towers[ti]!,
      pal = THEMES[cityById(s.beacon.id, seed, forceTheme)?.theme ?? 'celtic'].palette;
    (t.stripe.uniforms['uColor']!.value as Color).set(pal.accent[0]!);
    (t.roof.uniforms['uColor']!.value as Color).set(pal.roof[0]!);
    t.owner = i;
    t.group.visible = true;
    s.tower = ti;
  }

  return {
    horn,
    setSeed(s) {
      seed = s;
      dirty = true;
    },
    update(dt, x, z, worldSec, night, mist, ox, oz) {
      const cx = Math.floor(x / CELL),
        cz = Math.floor(z / CELL);
      if (dirty || cx !== cellX || cz !== cellZ) {
        cellX = cx;
        cellZ = cz;
        dirty = false;
        rebuild(x, z);
      }
      const k = Math.min(1, dt * 12),
        glowDay = 0.08 + 0.92 * night,
        beamNight = smooth(0.25, 0.85, night),
        beamBoost = 0.16 + 0.34 * mist;
      glowFog.value = 1 - 0.95 * night;
      horn.beacon = null;
      horn.dist = FAR_R;
      for (let i = 0; i < FAR_POOL; i++) {
        const s = far[i]!,
          b = s.beacon;
        let dist = Infinity;
        if (b) dist = Math.hypot(b.x - x, b.z - z);
        const live = dist < FAR_R;
        s.glow.visible = live;
        s.beams[0].visible = s.beams[1].visible = false;
        if (s.tower >= 0 && (!live || dist > TOWER_R * 1.1)) release(s);
        if (!live || !b) continue;
        if (dist < horn.dist) {
          horn.dist = dist;
          horn.beacon = b;
          horn.x = b.x - ox;
          horn.z = b.z - oz;
        }
        const target = lightAt(b.char, worldSec) ? 1 : 0;
        s.level = fresh ? target : s.level + (target - s.level) * k;
        s.pos.set(b.x - ox, b.y, b.z - oz);
        s.a.value = s.level * glowDay * (1 - smooth(FAR_R * 0.85, FAR_R, dist));
        // a lit lantern is a big soft bloom nearby, a bright dot far away
        s.s0.value = 3;
        s.s1.value = 0.004;
        const bA = s.level * beamNight * beamBoost;
        s.beamA.value = bA;
        if (bA > 0.01) {
          const ang = worldSec * BEAM_SPIN + b.char.phase * 2.1;
          s.dirs[0].set(Math.cos(ang), BEAM_TILT, Math.sin(ang));
          s.dirs[1].set(-Math.cos(ang), BEAM_TILT, -Math.sin(ang));
          s.beams[0].visible = s.beams[1].visible = true;
        }
        if (s.tower < 0 && dist < TOWER_R) claim(s, i);
        if (s.tower >= 0) {
          const tw = towers[s.tower]!,
            c = s.col,
            e = 0.06 + 1.1 * s.level * (0.15 + 0.85 * night);
          tw.group.position.set(b.x - ox, b.y - LIGHTHOUSE_H, b.z - oz);
          (tw.glass.uniforms['uEmissive']!.value as Color).setRGB(c.r * e, c.g * e, c.b * e);
        }
      }
      fresh = false;
      for (let i = 0; i < DIM_POOL; i++) {
        const s = dim[i]!;
        const dist = s.live ? Math.hypot(s.x - x, s.z - z) : Infinity;
        s.glow.visible = dist < DIM_R;
        if (!s.glow.visible) continue;
        s.pos.set(s.x - ox, s.y, s.z - oz);
        // cairns flicker gently; buoys pulse slowly
        const f =
          s.kind === 0
            ? 0.8 + 0.2 * Math.sin(worldSec * 5 + s.seed) * Math.sin(worldSec * 2.3 + s.seed * 2)
            : 0.5 + 0.5 * Math.sin(worldSec * 1.6 + s.seed);
        s.a.value = 0.3 * f * night * (1 - smooth(DIM_R * 0.6, DIM_R, dist));
        s.s0.value = 1.1;
        s.s1.value = 0.004;
      }
    },
    dispose() {
      scene.remove(root);
      glowGeo.dispose();
      beamGeo.dispose();
      for (const s of far) {
        (s.glow.material as ShaderMaterial).dispose();
        for (const b of s.beams) (b.material as ShaderMaterial).dispose();
      }
      for (const s of dim) (s.glow.material as ShaderMaterial).dispose();
      for (const t of towers) {
        t.group.traverse((o) => {
          if (!(o instanceof Mesh)) return;
          (o.geometry as BufferGeometry).dispose();
          const m = o.material as ShaderMaterial;
          if (m !== wall && m !== dark && m !== t.stripe && m !== t.roof && m !== t.glass) m.dispose(); // per-mesh outlines
        });
        t.stripe.dispose();
        t.roof.dispose();
        t.glass.dispose();
      }
      wall.dispose();
      dark.dispose();
    },
  };
}
