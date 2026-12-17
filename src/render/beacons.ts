// Lighthouse rendering: near tower models (fixed pool) with an always-lit lantern, far glow sprites + a rotating beam within
// each lighthouse's own range (1.3-1.7 km; fixed pool, rebuilt when the boat changes cell), and dim cairn / buoy lamps for
// plain islands (near range only). The lamp is white (a seeded colour temperature) and only shows, glow and beam, while the
// turning beam points at you (world/lighthouse.ts lightSeen); close to the tower the lantern room stays faintly visible.
// Light sprites fog with Beer-Lambert extinction, T = exp(-d * G.uFogDens * lightFogK) (festive.ts shares it): a bright point
// outlasts scenery (whose fog is the stylised exp(-(d k)^2), crisp near and gone by a few hundred metres in clear air), but
// still fades smoothly with distance, dies in mist and rain (denser air) and by day (bright airlight), and never outlives its range.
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
  SphereGeometry,
  ShaderMaterial,
  Vector3,
  type Scene,
} from 'three';
import { addOutlined, markShadow, toonMat } from './toon.ts';
import { farFlat, waveHeight } from '../ocean/waves.ts';
import { MASK_LAYER } from '../boat/model.ts';
import { G } from '../uniforms.ts';
import { cityById } from '../world/atlas.ts';
import { CELL, islandsNear, type IslandData } from '../world/gen.ts';
import {
  LIGHTHOUSE_H,
  LIGHT_RANGE_MAX,
  beamAzimuth,
  beamGain,
  kelvinRgb,
  lightSeen,
  lighthousesNear,
  type Beacon,
} from '../world/lighthouse.ts';
import { hash3, smooth } from '../world/rng.ts';
import { SAND_TOP, SHORE, groundY } from '../world/shore.ts';
import { buoyAt } from '../world/lobes.ts';
import { liveIslands } from '../world/query.ts';
import { WORLD_SPAWN } from '../world/state.ts';
import { THEMES, type ThemeId } from '../world/themes.ts';

const FAR_POOL = 24,
  TOWERS = 6,
  DIM_POOL = 8,
  /** Beacons are collected a bit wider than the longest range so a cell change never pops one in. */
  COLLECT_R = LIGHT_RANGE_MAX + CELL / 2,
  TOWER_R = 700,
  DIM_R = 650,
  BEAM_LEN = 700;

/** Extinction multiplier of every additive light sprite (here and in festive.ts): T = exp(-d * uFogDens * value). Set per frame. */
export const lightFogK = { value: 0.12 };
/** The k for a given night/mist; main computes it once per frame and hands it to beacons, festive and charting. */
export const lightFogFor = (night: number, mist: number): number => (0.35 + 1.5 * (1 - night)) * (1 + 0.5 * mist);

/** Debug: the world time at which the beam points at (or directly away from) (x, z). */
const heldTime = (b: Beacon, x: number, z: number, mode: 'toward' | 'away'): number =>
  ((Math.atan2(z - b.z, x - b.x) + (mode === 'away' ? Math.PI : 0) - b.phase) / (Math.PI * 2)) * b.period;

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
uniform vec3 uColor; uniform float uA, uFogDens, uFogMul;
varying vec2 vP; varying float vD;
void main(){
  float r = length(vP);
  if (r > 1.0 || uA < 0.003) discard;
  float core = exp(-r * r * 45.0), halo = pow(1.0 - r, 2.5) * 0.8;
  float T = exp(-vD * uFogDens * uFogMul);
  vec3 c = mix(uColor, vec3(1.0), core * 0.35) * (core * 2.0 + halo) * uA;
  gl_FragColor = vec4(c * T, 1.0);
}`;
const BEAM_PITCH = (2.5 * Math.PI) / 180,
  COS_E = Math.cos(BEAM_PITCH),
  SIN_E = Math.sin(BEAM_PITCH);
// Beam: a soft near-horizontal cone. A ribbon around its (near-horizontal) axis that faces the camera: x across -1..1, y along 0..1.
const BEAM_V = /* glsl */ `
uniform vec3 uPos, uDir; uniform float uLen, uW0, uW1;
varying vec2 vP; varying float vD; varying vec3 vV;
void main(){
  vec3 c = uPos + uDir * (position.y * uLen);
  vec3 view = c - cameraPosition;
  vec3 sx = cross(uDir, view);
  vec3 side = dot(sx, sx) < 1e-6 ? vec3(0.0, 1.0, 0.0) : normalize(sx);
  vP = position.xy; vD = length(view);
  vV = view;
  vec3 w = c + side * position.x * (uW0 + uW1 * position.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;
const BEAM_F = /* glsl */ `
uniform vec3 uColor; uniform float uA, uFogDens, uFogMul;
varying vec2 vP; varying float vD; varying vec3 vV;
uniform vec3 uDir;
void main(){
  float vS = length(cross(uDir, normalize(vV))); // 0 when the beam points at the camera
  float across = 1.0 - abs(vP.x);
  across = across * across * (3.0 - 2.0 * across); // soft edges, no hard rim
  across *= across;                                 // brighter along the axis, a faint haze at the edge
  float along = (1.0 - smoothstep(0.05, 1.0, vP.y)) * smoothstep(0.0, 0.04, vP.y) * smoothstep(6.0, 40.0, vD) * smoothstep(0.05, 0.25, vS); // end-on: fade out, the glow flash covers it
  float T = exp(-vD * uFogDens * uFogMul);
  gl_FragColor = vec4(uColor * (across * along * uA * T), 1.0);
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
    uniforms: { uFogDens: G.uFogDens, uFogMul: lightFogK, ...uniforms },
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
  update(
    dt: number,
    x: number,
    z: number,
    worldSec: number,
    night: number,
    mist: number,
    ox: number,
    oz: number,
    waveT: number,
  ): void;
  /** Change the seed (rebuilds on the next update). */
  setSeed(seed: number): void;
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

export function createBeacons(
  scene: Scene,
  seed: number,
  forceTheme: ThemeId | null = null,
  /** Debug: hold every beam at / away from the boat (screenshots). */
  hold: 'toward' | 'away' | null = null,
): Beacons {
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

  // ---- lamps: glow + one rotating beam per far slot; glow only for dim lamps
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
    beam: Mesh;
    dir: Vector3;
    beamA: { value: number };
    beacon: Beacon | null;
    tower: number;
  }
  const far: FarSlot[] = [];
  for (let i = 0; i < FAR_POOL; i++) {
    const lamp = makeGlow(24),
      beamA = { value: 0 },
      dir = new Vector3(1, 0, 0);
    const mk = (d: Vector3): Mesh => {
      const m = additive(BEAM_V, BEAM_F, {
        uPos: { value: lamp.pos },
        uDir: { value: d },
        uColor: { value: lamp.col },
        uA: beamA,
        uLen: { value: BEAM_LEN },
        uW0: { value: 3 },
        uW1: { value: 26 },
      });
      const b = new Mesh(beamGeo, m);
      b.layers.set(MASK_LAYER);
      b.frustumCulled = false;
      b.visible = false;
      root.add(b);
      return b;
    };
    far.push({ ...lamp, beam: mk(dir), dir, beamA, beacon: null, tower: -1 });
  }
  interface DimSlot extends Lamp {
    x: number;
    y: number;
    z: number;
    kind: 0 | 1 | 2;
    seed: number;
    live: boolean;
    /** Small cel model under the lamp: a buoy at sea, a stone cairn on land. */
    model: Group;
    buoy: Group;
    cairn: Group;
  }
  const dim: DimSlot[] = [];
  const red = toonMat(0xc8483c),
    pale = toonMat(0xf1ebdd),
    stone = toonMat(0x8a877f),
    stone2 = toonMat(0x6f6d68),
    shared = [red, pale, stone, stone2];
  const bodyGeo = new CylinderGeometry(0.35, 0.6, 0.9, 8).translate(0, 0.15, 0),
    topGeo = new CylinderGeometry(0.08, 0.35, 0.8, 8).translate(0, 1, 0),
    mastGeo = new CylinderGeometry(0.04, 0.04, 0.7, 5).translate(0, 1.75, 0),
    st1 = new SphereGeometry(0.5, 7, 5).scale(1, 0.6, 1).translate(0, 0.15, 0),
    st2 = new SphereGeometry(0.34, 7, 5).scale(1, 0.65, 1).translate(0.05, 0.62, 0),
    st3 = new SphereGeometry(0.22, 6, 5).scale(1, 0.7, 1).translate(-0.03, 0.98, 0.02);
  for (let i = 0; i < DIM_POOL; i++) {
    const buoy = new Group(),
      cairn = new Group(),
      model = new Group();
    addOutlined(buoy, bodyGeo, red, 0.05);
    addOutlined(buoy, topGeo, pale, 0.05);
    addOutlined(buoy, mastGeo, pale, 0.03);
    addOutlined(cairn, st1, stone, 0.05);
    addOutlined(cairn, st2, stone2, 0.05);
    addOutlined(cairn, st3, stone, 0.04);
    model.add(buoy, cairn);
    markShadow(model);
    model.visible = false;
    root.add(model);
    dim.push({ ...makeGlow(7), x: 0, y: 0, z: 0, kind: 0, seed: 0, live: false, model, buoy, cairn });
  }

  // ---- rebuild on cell change
  const found: IslandData[] = [],
    scratch: Beacon[] = [];
  let cellX = NaN,
    cellZ = NaN,
    dirty = true;

  function rebuild(x: number, z: number): void {
    lighthousesNear(x, z, COLLECT_R, seed, scratch, forceTheme);
    scratch.sort((p, q) => Math.hypot(p.x - x, p.z - z) - Math.hypot(q.x - x, q.z - z));
    for (let i = 0; i < FAR_POOL; i++) {
      const s = far[i]!,
        b = scratch[i] ?? null;
      s.beacon = b;
      s.tower = -1;
      if (!b) continue;
      const c = kelvinRgb(b.kelvin);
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
      const cairn = d.rock,
        buoy = cairn ? null : buoyAt(d, seed);
      if (!cairn && !buoy) continue; // boxed in by sister lobes
      const s = dim[n++]!,
        R = d.r * SHORE;
      s.x = buoy ? buoy.x : d.x + Math.cos(d.rockAng) * R * 0.62;
      s.z = buoy ? buoy.z : d.z + Math.sin(d.rockAng) * R * 0.62;
      s.y = cairn ? Math.max(SAND_TOP * 0.5, groundY(d.x, d.z, d.r, s.x, s.z)) : 0; // model base: the ground / the sea
      s.kind = cairn ? 0 : h < 0.3 ? 1 : 2;
      s.seed = h * 100;
      s.live = true;
      s.col.setRGB(1, 0.8, 0.5); // warm white, never coloured: a pink dot over open water reads as a ghost
    }
    for (; n < DIM_POOL; n++) dim[n]!.live = false;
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
    setSeed(s) {
      seed = s;
      dirty = true;
    },
    update(_dt, x, z, worldSec, night, mist, ox, oz, waveT) {
      const cx = Math.floor(x / CELL),
        cz = Math.floor(z / CELL);
      if (dirty || cx !== cellX || cz !== cellZ) {
        cellX = cx;
        cellZ = cz;
        dirty = false;
        rebuild(x, z);
      }
      const glowDay = 0.08 + 0.92 * night,
        beamNight = smooth(0.25, 0.85, night),
        beamBoost = 0.2 + 0.5 * mist;
      // by day the sky is bright and lights wash out (more extinction); mist thickens the air on top of G.uFogDens
      lightFogK.value = lightFogFor(night, mist);
      for (let i = 0; i < FAR_POOL; i++) {
        const s = far[i]!,
          b = s.beacon;
        let dist = Infinity;
        if (b) dist = Math.hypot(b.x - x, b.z - z);
        const live = !!b && dist < b.range;
        s.glow.visible = live;
        s.beam.visible = false;
        if (s.tower >= 0 && (!live || dist > TOWER_R * 1.1)) release(s);
        if (!live || !b) continue;
        // the beam points at you: a flash. Close in the lantern room stays faintly lit and the beam shows from the side.
        const t = hold ? heldTime(b, x, z, hold) : worldSec,
          near = 1 - smooth(150, 450, dist),
          seen = lightSeen(b, t, x, z),
          wide = beamGain(b, t, x, z, 0.6) * (1 - smooth(b.range * 0.75, b.range, dist));
        s.pos.set(b.x - ox, b.y, b.z - oz);
        s.a.value = glowDay * (seen + 0.12 * near);
        // a lit lantern is a big soft bloom nearby, a bright dot far away; the flash swells the bloom
        s.s0.value = 3;
        s.s1.value = 0.004 + 0.004 * seen;
        const bA = beamNight * beamBoost * (wide + 0.35 * near);
        s.beamA.value = bA;
        if (bA > 0.01) {
          const ang = beamAzimuth(b, t);
          s.dir.set(Math.cos(ang) * COS_E, SIN_E, Math.sin(ang) * COS_E); // slight upward pitch: it stays above the horizon and clears a boat at sea
          s.beam.visible = true;
        }
        if (s.tower < 0 && dist < TOWER_R) claim(s, i);
        if (s.tower >= 0) {
          const tw = towers[s.tower]!,
            c = s.col,
            e = 0.06 + 1.1 * Math.min(1, 0.3 * near + wide) * (0.15 + 0.85 * night);
          tw.group.position.set(b.x - ox, b.y - LIGHTHOUSE_H, b.z - oz);
          (tw.glass.uniforms['uEmissive']!.value as Color).setRGB(c.r * e, c.g * e, c.b * e);
        }
      }
      for (let i = 0; i < DIM_POOL; i++) {
        const s = dim[i]!;
        const dist = s.live ? Math.hypot(s.x - x, s.z - z) : Infinity;
        s.glow.visible = s.model.visible = dist < DIM_R;
        if (!s.glow.visible) continue;
        const sea = s.kind !== 0,
          h = sea ? waveHeight(s.x, s.z, waveT) * farFlat(s.x, s.z, x, z) : s.y;
        s.buoy.visible = sea;
        s.cairn.visible = !sea;
        s.model.position.set(s.x - ox, h, s.z - oz);
        s.model.rotation.set(sea ? 0.08 * Math.sin(worldSec * 0.9 + s.seed) : 0, s.seed, 0);
        s.pos.set(s.x - ox, h + (sea ? 2.15 : 1.25), s.z - oz);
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
        (s.beam.material as ShaderMaterial).dispose();
      }
      for (const s of dim) (s.glow.material as ShaderMaterial).dispose();
      for (const g of [bodyGeo, topGeo, mastGeo, st1, st2, st3]) g.dispose();
      for (const s of dim)
        s.model.traverse((o) => {
          if (!(o instanceof Mesh)) return;
          (o.geometry as BufferGeometry).dispose();
          if (!shared.includes(o.material as ShaderMaterial)) (o.material as ShaderMaterial).dispose(); // per-mesh outlines
        });
      for (const m of shared) m.dispose();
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
