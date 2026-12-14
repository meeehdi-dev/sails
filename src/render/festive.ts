// Festival decorations: while a theme celebrates, its cities wear lights (bulb strings, torches, bonfires, lanterns on the water,
// fireflies, a light parade, fireworks). One additive billboard quad per light, instanced, animated entirely in the vertex shader
// (nothing is touched per frame but a few uniforms). A pool of SLOTS cities; layouts are built when a city is assigned
// (world/festivelayout.ts). Far away only the glow shows: a big soft halo per town plus a pixel floor on every light.
// update() allocates nothing.
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  ShaderMaterial,
  Vector3,
  type Scene,
} from 'three';
import { MASK_LAYER } from '../boat/model.ts';
import { additive, lightFogK, quad } from './beacons.ts';
import { outlineMat, toonMat } from './toon.ts';
import { G } from '../uniforms.ts';
import { cityOf } from '../world/city.ts';
import { decorate } from '../world/decor.ts';
import { hash3 } from '../world/rng.ts';
import { CELL, islandsNear, type IslandData } from '../world/gen.ts';
import {
  KIND,
  MAX_PROPS,
  PSTRIDE,
  STRIDE,
  burstsBetween,
  festiveLayout,
  moverAt,
  newBurst,
  newLayout,
  type Burst,
  type Layout,
  type MoverPose,
} from '../world/festivelayout.ts';
import { FESTIVALS } from '../world/festival.ts';
import { CRACKLE_S, LOOK_FLOATS, LOOK_LIFE, LOOK_ROWS, burstLook, newLook, packLook } from '../world/fireworklook.ts';
import { SHORE } from '../world/shore.ts';
import { WORLD_SPAWN } from '../world/state.ts';
import { themeOf, type ThemeId } from '../world/themes.ts';

const SLOTS = 4,
  /** Collection radius (m); beyond VIS_R a town is not drawn at all (you must sail to a festival to see it). */
  COLLECT_R = 1900,
  VIS_R = 1500,
  /** The loop clock wraps at this many seconds; every light's period divides it. */
  WRAP = 600,
  /** Seconds for the holders (posts, strings) to rise / sink at the start / end of the festival night. */
  FADE_S = 1.6,
  /** Extra beam slots per city for the carried lanterns and rafts that move (3 beams per parade bearer / water lantern). */
  MOVER_BEAMS = 512,
  OUTLINE = 0.04;

const VERT = /* glsl */ `
uniform vec3 uCenter; uniform float uClock, uA, uPx;
attribute vec4 iA, iB, iC, iD;
varying vec2 vP; varying vec3 vCol; varying float vI, vD, vHalo;
const float TAU = 6.2831853;
// every time frequency is a whole number of turns per 600 s, so the clock wraps without a jump
float fr(float f){ float w = TAU / 600.0; return floor(f / w + 0.5) * w; }
void main(){
  vec3 p = iA.xyz; float size = iA.w * 1.9, kind = iB.w, ph = iC.x, per = iC.y;
  float k = uClock / per, l = fract(k + ph), I = 1.0, halo = 0.0;
  if (kind < 0.5) {                       // lamp: a steady bulb with a tiny shimmer
    I = 0.86 + 0.14 * sin(uClock * fr(2.3) + ph * 60.0);
  } else if (kind < 1.5) {                // flame / embers
    if (iC.z > 0.5) {                     // ember: rises from the fire and cools
      p.y += l * iC.w; p.x += sin(l * 7.0 + ph * 30.0) * 1.6; p.z += cos(l * 6.0 + ph * 20.0) * 1.6;
      I = (1.0 - l) * (1.0 - l); size *= 0.5 + 0.5 * (1.0 - l);
    } else I = 0.72 + 0.28 * sin(uClock * fr(9.0 + ph * 4.0) + ph * 50.0) * sin(uClock * fr(5.3) + ph * 20.0);
  } else if (kind < 2.5) {                // paper lantern on the water: drifts a little, bobs
    float a = TAU * k + ph * 40.0;
    p.xz += vec2(sin(a), cos(a * 1.0)) * iC.w;
    p.y += sin(uClock * fr(1.3) + ph * 30.0) * 0.12;
    I = 0.75 + 0.25 * sin(uClock * fr(1.7) + ph * 33.0);
  } else if (kind < 3.5) {                // firefly: wanders and blinks
    float a = TAU * k + ph * 40.0;
    p += vec3(sin(a * 3.0), 0.4 * sin(a * 4.0 + 1.0), cos(a * 2.0)) * iC.w;
    I = smoothstep(0.25, 0.95, 0.5 + 0.5 * sin(TAU * k * 5.0 + ph * 50.0));
  } else if (kind < 4.5) {                // parade: a ring of lights walking round the island
    float a = TAU * l;
    p = vec3(cos(a) * iC.z, iA.y + abs(sin(a * 40.0)) * 0.35, sin(a) * iC.z);
    I = 0.9;
  } else if (kind < 5.5) {                // firework: the rocket (iC.w > 0.5)
    float t = l * per, t0 = iC.z;
    if (iC.w > 0.5) {
      float u = t / t0;
      if (u > 1.0) { I = 0.0; } else { p.y = iD.w * (1.0 - (1.0 - u) * (1.0 - u)) ; I = 0.5 + 0.5 * u; size *= 0.5; }
    } // the stars of the burst are drawn by SPARK_V (from the shared burst schedule)
  } else { halo = 1.0; I = 0.9 + 0.1 * sin(uClock * fr(0.9)); } // halo over the town
  vec3 w = uCenter + p;
  vD = length(w - cameraPosition);
  vP = position.xy; vCol = iB.xyz; vHalo = halo; vI = I * uA;
  if (halo > 0.5) vI *= smoothstep(40.0, 260.0, vD) * 1.1;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  // never smaller than ~uPx pixels (half-size): 2 tan(fov/2) = 1.1547 for the 60 degree camera
  float s = halo > 0.5 ? size : max(size, vD * uPx * 1.1547 / uRes.y);
  if (vI < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  gl_Position = projectionMatrix * viewMatrix * vec4(w + (right * position.x + up * position.y) * s, 1.0);
}`;

/** Concurrent bursts drawn, stars per burst (all its shells), trail samples per star, crackle sparks per burst. */
const MAXB = 6,
  STARS = 260,
  TRAIL = 6,
  CRACKLE = 220,
  PER = STARS * TRAIL + CRACKLE,
  ROWS = LOOK_ROWS;

// The stars of every burst: one instance per (burst slot, star, trail sample) plus crackle sparks. Everything (shape, flight, fade,
// trail, crackle pops) is computed here from the burst's uniform rows (world/fireworklook.ts packLook) and its age; the CPU only
// writes age and position of a handful of bursts per frame.
const SPARK_V = /* glsl */ `
uniform vec4 uB[${MAXB * ROWS}]; uniform float uPx;
attribute vec4 aI;
varying vec2 vP; varying vec3 vCol; varying float vI, vD, vHalo;
const float TAU = 6.2831853, TR = ${TRAIL}.0, CR_S = ${CRACKLE_S.toFixed(2)};
float hash(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
void main(){
  int b = int(aI.x + 0.5) * ${ROWS};
  vec4 R0 = uB[b], R1 = uB[b+1], R2 = uB[b+2], R3 = uB[b+3], R4 = uB[b+4], R5 = uB[b+5], R6 = uB[b+6], R7 = uB[b+7], R8 = uB[b+8];
  float idx = aI.y, age = R0.w, seed = R2.w, I = 0.0, sz = 1.0;
  vec3 p = R0.xyz, col = R1.xyz;
  if (R8.x > 0.0) {
    if (aI.w < 0.5) {
      // ---- a star of a shell
      float n = R4.x, sh = mod(idx, n), j = floor(idx / n), M = floor(${STARS}.0 * R8.y / n);
      float shape = floor(R1.w + 0.5);
      float dt = sh < 0.5 ? R6.x : sh < 1.5 ? R6.y : sh < 2.5 ? R6.z : sh < 3.5 ? R6.w : R7.x;
      float hs = hash(seed * 97.0 + sh * 13.0);
      vec3 off = sh > 0.5 ? (vec3(hash(hs * 91.0), hash(hs * 53.0) * 0.5, hash(hs * 71.0)) - vec3(0.5, 0.25, 0.5)) * 56.0 : vec3(0.0);
      if (j < M && (aI.z < 0.5 || R5.w > 0.0)) {
        float hj = hash(j * 7.13 + sh * 131.7 + seed * 1000.0);
        float u = 1.0 - 2.0 * (j + 0.5) / M, ph = j * 2.399963 + seed * TAU + sh * 1.7, sr = sqrt(max(0.0, 1.0 - u * u));
        vec3 dir = vec3(cos(ph) * sr, u, sin(ph) * sr);
        float spd = R3.x * R7.y * (sh > 0.5 ? 0.8 : 1.0) * (0.9 + 0.2 * hj), drag = R3.z, g = R3.y, burn = R3.w, lag = 0.0, br = 1.0;
        if (R4.z > 0.5 && mod(j, 2.0) < 0.5) col = R2.xyz;
        if (shape > 6.5) {                                  // double break: every third star is the inner shell
          if (mod(j, 3.0) < 0.5) { spd *= 0.5; col = R2.xyz; lag = 0.3; }
          else col = R1.xyz;
        } else if (shape > 5.5) {                           // strobe: blinking silver stars
          br = 2.4; sz = 0.8;
        } else if (shape > 4.5) {                           // crossette: groups of 5 (a parent and its four children)
          float G = floor(j / 5.0), Mg = max(1.0, floor(M / 5.0)), ug = 1.0 - 2.0 * (G + 0.5) / Mg, sg = sqrt(max(0.0, 1.0 - ug * ug)), pg = G * 2.399963 + seed * TAU + sh * 1.7;
          dir = vec3(cos(pg) * sg, ug, sin(pg) * sg);
        } else if (shape > 3.5) {                           // ring: in the plane normal to R5.xyz
          vec3 nrm = R5.xyz, e1 = normalize(cross(nrm, abs(nrm.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0))), e2 = cross(nrm, e1);
          float th = j / M * TAU + seed * TAU;
          dir = cos(th) * e1 + sin(th) * e2; g *= 0.4; sz = 1.1;
        } else if (shape > 2.5) {                           // palm: a few thick arms that rise and curve, a trunk trail below
          float A = R7.z, T = floor(M * 0.14);
          if (j < T) { dir = vec3(0.0); spd = 0.0; lag = j * 0.07; g *= 0.7; col = vec3(1.0, 0.72, 0.3); sz = 1.0; }
          else {
            float a = mod(j - T, A), m = floor((j - T) / A), el = 0.35 + 0.65 * hash(a * 3.1 + seed * 50.0), az = a / A * TAU + seed * TAU;
            dir = normalize(vec3(cos(az) * cos(el), sin(el) + 0.25, sin(az) * cos(el))); lag = m * 0.04; sz = 1.5; spd *= 0.95; g *= 1.2; col = R1.xyz;
          }
        } else if (shape > 1.5) { sz = 0.9; br = 1.1; }     // willow: golden, hangs and falls
        float th = age - dt - lag, dtT = R5.w / (TR - 1.0);
        float tk = th - aI.z * dtT, ts = R8.z;
        if (tk > 0.0) {
          float te = tk;
          vec3 pos = off + dir * (spd * (1.0 - exp(-drag * te)) / drag);
          float fall = 0.5 * g * te * te;
          if (shape > 4.5 && shape < 5.5) {
            vec3 pd = off + dir * (spd * (1.0 - exp(-drag * min(te, ts))) / drag);
            float c = mod(j, 5.0);
            if (te < ts) { if (c > 0.5) br = 0.0; pos = pd; }
            else if (c < 3.5) {
              vec3 e1 = normalize(cross(dir, vec3(0.31, 0.9, 0.27))), e2 = cross(dir, e1);
              vec3 cd = c < 0.5 ? e1 : c < 1.5 ? -e1 : c < 2.5 ? e2 : -e2;
              float q = te - ts;
              pos = pd + cd * 26.0 * (1.0 - exp(-2.2 * q)) / 2.2 + dir * 5.0 * q;
              if (th - ts < 0.25) br = 2.2; // the flash of the split
            } else br = 0.0;
          }
          pos.y -= fall;
          p += pos;
          float f = max(0.0, 1.0 - th / burn);
          I = pow(f, R4.w) * br * (th < 0.15 ? 2.6 : 1.5) * (0.8 + 0.2 * sin(th * 27.0 + hj * 90.0));
          if (shape > 5.5 && shape < 6.5) I *= step(0.5, fract(th * R7.w + hj * 7.0)); // strobe blink
          if (shape > 2.5 && shape < 3.5 && j < floor(M * 0.14)) I *= 0.8 * smoothstep(0.0, 0.3, th);
          if (aI.z > 0.5) { float k = aI.z / TR; I *= 0.6 * (1.0 - k) * (1.0 - k); sz *= 1.0 - 0.45 * k; }
          if (th < 0.0) I = 0.0;
          col = mix(col, vec3(1.0), 0.5 * exp(-th * 7.0)); // white-hot at the break
          sz *= 5.0 + 2.0 * f;
        }
      }
    } else if (R4.y >= 0.0 && age > R4.y && age < R4.y + CR_S) {
      // ---- crackle: tiny white-gold sparks that pop at random places after the break and flicker out
      float ac = age - R4.y, L = 0.28 + 0.5 * hash(idx * 1.3 + 9.0), c0 = ac / L + hash(idx * 5.1 + 2.0), cyc = floor(c0), pp = c0 - cyc;
      float cs = idx * 17.0 + cyc * 3.9 + seed * 100.0;
      vec3 d = normalize(vec3(hash(cs) - 0.5, hash(cs + 1.7) - 0.5, hash(cs + 3.1) - 0.5) + 1e-4);
      p += d * (14.0 + 34.0 * hash(cs + 5.0)) + vec3(0.0, -6.0 - 3.0 * ac, 0.0);
      I = step(0.4, hash(cs + 8.0)) * exp(-pp * 7.0) * 3.2 * (1.0 - ac / CR_S);
      col = mix(vec3(1.0, 0.82, 0.45), vec3(1.0), hash(cs + 11.0));
      sz = 2.6;
    }
  }
  vI = I * R8.x; vCol = col; vHalo = 0.0; vP = position.xy;
  vec3 w = p; // positions are already relative to the floating origin
  vD = length(w - cameraPosition);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float s = max(sz, vD * uPx * 1.1547 / uRes.y);
  if (vI < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  gl_Position = projectionMatrix * viewMatrix * vec4(w + (right * position.x + up * position.y) * s, 1.0);
}`;
const FRAG = /* glsl */ `
uniform float uFogDens, uFogMul;
varying vec2 vP; varying vec3 vCol; varying float vI, vD, vHalo;
void main(){
  float r = length(vP);
  if (r > 1.0) discard;
  float core = exp(-r * r * 40.0), halo = pow(1.0 - r, 2.5) * 0.8;
  float T = exp(-vD * uFogDens * uFogMul); // same extinction as the lighthouse lights (beacons.ts lightFogK)
  vec3 c = vHalo > 0.5 ? vCol * pow(1.0 - r, 2.0) * vI * mix(0.0, 1.0, smoothstep(-0.25, 0.2, vP.y))
                       : mix(vCol, vec3(1.0), core * 0.4) * (core * 2.4 + halo * 1.2) * vI;
  gl_FragColor = vec4(c * T, 1.0);
}`;

/** Beam geometry: a unit box spanning z 0..1 (x, y centred), so a beam is one scale + one orientation. */
const _beamGeo = (): BufferGeometry => new BoxGeometry(1, 1, 1).translate(0, 0, 0.5);

/** Writes the instance matrix of a square beam from (x0,y0,z0) to (x1,y1,z1), thickness t, grown by `g` on every side. Allocation-free. */
function setBeam(
  a: Float32Array,
  i: number,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  t: number,
  g: number,
): void {
  let dx = x1 - x0,
    dy = y1 - y0,
    dz = z1 - z0;
  const L = Math.hypot(dx, dy, dz) || 1e-6;
  dx /= L;
  dy /= L;
  dz /= L;
  // x axis = +y cross dir (for a vertical beam: +x), y axis = dir cross x
  let ux = dz,
    uy = 0,
    uz = -dx;
  if (Math.abs(dy) > 0.999) {
    ux = 1;
    uz = 0;
  }
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul;
  uy /= ul;
  uz /= ul;
  const vx = dy * uz - dz * uy,
    vy = dz * ux - dx * uz,
    vz = dx * uy - dy * ux;
  const s = t + 2 * g,
    l = L + 2 * g,
    o = i * 16;
  a[o] = ux * s;
  a[o + 1] = uy * s;
  a[o + 2] = uz * s;
  a[o + 3] = 0;
  a[o + 4] = vx * s;
  a[o + 5] = vy * s;
  a[o + 6] = vz * s;
  a[o + 7] = 0;
  a[o + 8] = dx * l;
  a[o + 9] = dy * l;
  a[o + 10] = dz * l;
  a[o + 11] = 0;
  a[o + 12] = x0 - dx * g;
  a[o + 13] = y0 - dy * g;
  a[o + 14] = z0 - dz * g;
  a[o + 15] = 1;
}

interface Slot {
  /** Holders: every light's post, pole, log pile, string line, raft; outlined. */
  props: InstancedMesh;
  ink: InstancedMesh;
  /** Offsets (floats) of the moving lights (parade, water lanterns) in lay.data. */
  movers: number[];
  /** 0..1: how far the holders have risen (they rise and sink with the festival night). */
  fade: number;
  /** The festival is over (or going): sink, then free. */
  ending: boolean;
  mesh: Mesh;
  geo: InstancedBufferGeometry;
  buf: InstancedInterleavedBuffer;
  lay: Layout;
  center: Vector3;
  uniforms: ShaderMaterial['uniforms'];
  /** Island id, '' when free. */
  id: string;
  x: number;
  z: number;
}

/** The nearest celebrating city (reused object), for audio and the stamp. */
export interface FestiveNear {
  active: boolean;
  id: string;
  theme: ThemeId;
  sound: 'fireworks' | 'bonfire' | null;
  /** World coordinates of the island centre, metres from its shoreline. */
  x: number;
  z: number;
  dist: number;
}

export interface Festive {
  /** `active` = themes celebrating now; `night` 0..1 (lampFade). Call after the floating origin moved. */
  update(
    dt: number,
    x: number,
    z: number,
    worldSec: number,
    night: number,
    active: readonly ThemeId[],
    ox: number,
    oz: number,
    fogK: number,
  ): void;
  readonly near: FestiveNear;
  /** Bursts of every drawn town with t0 <= t < t1 (world seconds) into `out` (same schedule the shader draws); returns the count. */
  bursts: (t0: number, t1: number, out: Burst[]) => number;
  setSeed(seed: number): void;
  dispose(): void;
}

const _pose: MoverPose = { x: 0, y: 0, z: 0 };
const _col = new Color();
let _dt = 0;

export function createFestive(scene: Scene, seed: number, force: ThemeId | null): Festive {
  const base = quad();
  const beamGeo = _beamGeo();
  const wood = toonMat(0xffffff);
  const ink = outlineMat(0, wood.uniforms['uFogMul'] as { value: number });
  const CAP = MAX_PROPS + MOVER_BEAMS;
  const slots: Slot[] = [];
  for (let i = 0; i < SLOTS; i++) {
    const geo = new InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.getAttribute('position'));
    const lay = newLayout();
    const buf = new InstancedInterleavedBuffer(lay.data, STRIDE, 1);
    for (const [j, name] of ['iA', 'iB', 'iC', 'iD'].entries())
      geo.setAttribute(name, new InterleavedBufferAttribute(buf, 4, j * 4));
    geo.instanceCount = 0;
    const center = new Vector3();
    const uniforms: ShaderMaterial['uniforms'] = {
      uCenter: { value: center },
      uClock: { value: 0 },
      uA: { value: 0 },
      uPx: { value: 2.2 },
      uRes: G.uRes,
    };
    const mat = additive('uniform vec2 uRes;\n' + VERT, FRAG, uniforms);
    const mesh = new Mesh(geo, mat);
    mesh.layers.set(MASK_LAYER); // additive sprites stay out of the under-water pass
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
    const props = new InstancedMesh(beamGeo, wood, CAP),
      outline = new InstancedMesh(beamGeo, ink, CAP);
    props.instanceColor = new InstancedBufferAttribute(new Float32Array(CAP * 3), 3);
    for (const m of [props, outline]) {
      m.frustumCulled = false;
      m.visible = false;
      m.count = 0;
      scene.add(m);
    }
    slots.push({
      props,
      ink: outline,
      movers: [],
      fade: 0,
      ending: false,
      mesh,
      geo,
      buf,
      lay,
      center,
      uniforms,
      id: '',
      x: 0,
      z: 0,
    });
  }

  // The stars of the bursts: ONE shared instanced mesh (MAXB bursts x PER sprites), every burst's look in the uBursts uniform rows.
  const bu = new Float32Array(MAXB * LOOK_FLOATS),
    keys = new Float64Array(MAXB).fill(-1),
    used = new Uint8Array(MAXB),
    looks = newLook(),
    tmp = Array.from({ length: 16 }, newBurst),
    sparkGeo = new InstancedBufferGeometry(),
    ia = new Float32Array(MAXB * PER * 4);
  for (let b = 0, o = 0; b < MAXB; b++) {
    for (let i = 0; i < STARS; i++) for (let t = 0; t < TRAIL; t++, o += 4) ia.set([b, i, t, 0], o);
    for (let i = 0; i < CRACKLE; i++, o += 4) ia.set([b, i, 0, 1], o);
  }
  sparkGeo.index = base.index;
  sparkGeo.setAttribute('position', base.getAttribute('position'));
  sparkGeo.setAttribute('aI', new InstancedBufferAttribute(ia, 4));
  sparkGeo.instanceCount = 0;
  const sparkMat = additive('uniform vec2 uRes;\n' + SPARK_V, FRAG, {
      uB: { value: bu },
      uRes: G.uRes,
      uPx: { value: 2.2 },
    }),
    sparks = new Mesh(sparkGeo, sparkMat);
  sparks.layers.set(MASK_LAYER);
  sparks.frustumCulled = false;
  sparks.visible = false;
  scene.add(sparks);
  // Place budget: places already held keep them (a live burst never vanishes); free places go to new bursts nearest first.
  // heldEnd[m] = world second when place m frees up. The audio asks `drawn` so sound and picture agree.
  const heldEnd = new Float64Array(MAXB).fill(-1),
    cand = Array.from({ length: 32 }, () => ({ b: newBurst(), a: 0, d: 0 }));
  let camX = 0,
    camZ = 0;
  const dist = (b: Burst): number => Math.hypot(b.x - camX, b.z - camZ);
  /** A burst's key made unique per town (the layout's keys repeat between towns). */
  function townKeys(s: Slot, out: Burst[], from: number, to: number): void {
    for (let i = from; i < to; i++) out[i]!.key = hash3(out[i]!.key, Math.round(s.x), Math.round(s.z));
  }
  const held = (key: number): number => {
    for (let m = 0; m < MAXB; m++) if (keys[m] === key) return m;
    return -1;
  };
  /** Will burst `out[i]` (of the first n) be drawn? Held places always; a new burst needs a free place not taken by a nearer new one. */
  function drawn(out: Burst[], i: number, n: number): boolean {
    const b = out[i]!;
    if (held(b.key) >= 0) return true;
    let free = 0,
      nearer = 0;
    for (let m = 0; m < MAXB; m++) if (heldEnd[m]! <= b.t) free++;
    const d = dist(b);
    for (let j = 0; j < n; j++) {
      const o = out[j]!;
      if (j === i || held(o.key) >= 0 || Math.abs(o.t - b.t) >= LOOK_LIFE) continue;
      const dj = dist(o);
      if (dj < d || (dj === d && j < i)) nearer++;
    }
    return nearer < free;
  }
  /** Shows the bursts of every drawn town that are alive now (<= MAXB places). */
  function updateBursts(now: number, ox: number, oz: number): void {
    used.fill(0);
    let any = false,
      nc = 0,
      top = 0;
    const put = (q: number, b: Burst, a: number): void => {
      used[q] = 1;
      heldEnd[q] = b.t + LOOK_LIFE;
      any = true;
      top = Math.max(top, q + 1);
      const o = q * LOOK_FLOATS;
      bu[o] = b.x - ox;
      bu[o + 1] = b.y;
      bu[o + 2] = b.z - oz;
      bu[o + 3] = now - b.t;
      bu[o + 32] = a;
    };
    // pass 1: every burst that already holds a place keeps it; the rest become candidates
    for (const s of slots) {
      if (s.id === '' || !s.mesh.visible) continue;
      const a = s.uniforms['uA']!.value as number,
        n = burstsBetween(s.lay, s.x, s.z, now - LOOK_LIFE, now + 1e-6, tmp);
      townKeys(s, tmp, 0, n);
      for (let k = 0; k < n; k++) {
        const b = tmp[k]!,
          q = held(b.key);
        if (q >= 0) put(q, b, a);
        else if (nc < cand.length) {
          const c = cand[nc++]!;
          Object.assign(c.b, b);
          c.a = a;
          c.d = dist(b);
          for (let j = nc - 1; j > 0 && cand[j - 1]!.d > cand[j]!.d; j--)
            [cand[j - 1], cand[j]] = [cand[j]!, cand[j - 1]!];
        }
      }
    }
    // free the places of bursts that ended, then pass 2: nearest new bursts take the free places; the farthest are dropped
    for (let m = 0; m < MAXB; m++)
      if (!used[m]) {
        keys[m] = -1;
        heldEnd[m] = -1;
        bu[m * LOOK_FLOATS + 32] = 0;
      }
    for (let c = 0, q = 0; c < nc; c++) {
      while (q < MAXB && used[q]) q++;
      if (q >= MAXB) break;
      const e = cand[c]!;
      keys[q] = e.b.key;
      packLook(burstLook(e.b.key, looks), bu, q * LOOK_FLOATS);
      put(q, e.b, e.a);
    }
    sparkGeo.instanceCount = top * PER;
    sparks.visible = any;
  }

  const found: IslandData[] = [],
    cands: { island: IslandData; theme: ThemeId }[] = [];
  const near: FestiveNear = { active: false, id: '', theme: 'celtic', sound: null, x: 0, z: 0, dist: 0 };
  let cellKey = NaN,
    dirty = true;

  function rebuild(x: number, z: number): void {
    islandsNear(x, z, COLLECT_R, seed, found, WORLD_SPAWN);
    cands.length = 0;
    for (const i of found) if (i.city) cands.push({ island: i, theme: themeOf(i, seed, force).id });
  }
  const taken = (id: string): boolean => {
    for (let q = 0; q < SLOTS; q++) if (slots[q]!.id === id) return true;
    return false;
  };
  function release(s: Slot): void {
    s.id = '';
    s.props.visible = s.ink.visible = false;
    s.mesh.visible = false;
    s.geo.instanceCount = 0;
  }
  /** Static beams (once per assignment): matrices, colours; the outline gets a slightly bigger twin of every solid beam. */
  function loadProps(s: Slot): void {
    const p = s.lay.props,
      pm = s.props.instanceMatrix.array as Float32Array,
      im = s.ink.instanceMatrix.array as Float32Array;
    for (let i = 0; i < s.lay.np; i++) {
      const o = i * PSTRIDE,
        line = p[o + 7]! > 0.5;
      setBeam(pm, i, p[o]!, p[o + 1]!, p[o + 2]!, p[o + 4]!, p[o + 5]!, p[o + 6]!, p[o + 3]!, 0);
      // ropes are lines: no hull (a thin box with a hull would be all ink); collapse their twin
      if (line) im.fill(0, i * 16, i * 16 + 16);
      else setBeam(im, i, p[o]!, p[o + 1]!, p[o + 2]!, p[o + 4]!, p[o + 5]!, p[o + 6]!, p[o + 3]!, OUTLINE);
      s.props.setColorAt(i, _col.setRGB(p[o + 8]!, p[o + 9]!, p[o + 10]!));
    }
    // carried lanterns, rafts and bearers (3 beams each, after the static ones): their colours never change
    let n = s.lay.np;
    for (const o of s.movers) {
      if (n + 3 > CAP) break;
      const d = s.lay.data;
      for (let k = 0; k < 3; k++) {
        if (k === 0) _col.setRGB(0.42, 0.29, 0.18);
        else if (k === 1) _col.setRGB(0.55 + d[o + 4]! * 0.45, 0.5 + d[o + 5]! * 0.4, 0.45 + d[o + 6]! * 0.3);
        else _col.setRGB(0.26, 0.18, 0.14);
        s.props.setColorAt(n + k, _col);
      }
      n += 3;
    }
    s.props.instanceColor!.needsUpdate = true;
    s.props.instanceMatrix.needsUpdate = true;
    s.ink.instanceMatrix.needsUpdate = true;
  }
  /** The carried lanterns and rafts follow their lights (the same motion as the vertex shader), 3 beams each. */
  function moveProps(s: Slot, clock: number): void {
    const d = s.lay.data,
      pm = s.props.instanceMatrix.array as Float32Array,
      im = s.ink.instanceMatrix.array as Float32Array,
      sx = s.lay.np;
    let n = sx;
    for (const o of s.movers) {
      if (n + 3 > CAP) break;
      moverAt(d, o, clock, _pose);
      const size = d[o + 3]!,
        x = _pose.x,
        y = _pose.y,
        z = _pose.z,
        parade = d[o + 7] === KIND.parade;
      // beam 1: raft / pole; 2: paper lantern; 3: its cap or the bearer
      if (parade) {
        setBeam(pm, n, x, y, z, x, y + 2.35, z, 0.07, 0);
        setBeam(pm, n + 1, x, y + 2.35, z, x, y + 2.9, z, 0.5, 0);
        setBeam(pm, n + 2, x, y, z, x, y + 1.5, z, 0.5, 0);
        setBeam(im, n, x, y, z, x, y + 2.35, z, 0.07, OUTLINE);
        setBeam(im, n + 1, x, y + 2.35, z, x, y + 2.9, z, 0.5, OUTLINE);
        setBeam(im, n + 2, x, y, z, x, y + 1.5, z, 0.5, OUTLINE);
      } else {
        setBeam(pm, n, x, y - 0.06, z, x, y + 0.1, z, size * 1.3, 0);
        setBeam(pm, n + 1, x, y + 0.1, z, x, y + 0.92, z, size * 0.62, 0);
        setBeam(pm, n + 2, x, y + 0.92, z, x, y + 1.0, z, size * 0.4, 0);
        setBeam(im, n, x, y - 0.06, z, x, y + 0.1, z, size * 1.3, OUTLINE);
        setBeam(im, n + 1, x, y + 0.1, z, x, y + 0.92, z, size * 0.62, OUTLINE);
        setBeam(im, n + 2, x, y + 0.92, z, x, y + 1.0, z, size * 0.4, OUTLINE);
      }
      n += 3;
    }
    s.props.count = s.ink.count = n;
    for (const m of [s.props, s.ink]) {
      m.instanceMatrix.clearUpdateRanges();
      m.instanceMatrix.addUpdateRange(sx * 16, (n - sx) * 16); // only the moving instances change
      m.instanceMatrix.needsUpdate = true;
    }
  }
  function assign(s: Slot, i: IslandData): void {
    const decor = decorate(i, seed, force),
      city = cityOf(i, seed, decor, force);
    if (!city) return;
    festiveLayout(i, seed, city, decor, s.lay);
    s.buf.needsUpdate = true;
    s.geo.instanceCount = s.lay.n;
    s.fade = 0;
    s.ending = false;
    s.movers.length = 0;
    for (let k = 0; k < s.lay.n; k++) {
      const kind = s.lay.data[k * STRIDE + 7];
      if (kind === KIND.parade || kind === KIND.water) s.movers.push(k * STRIDE);
    }
    loadProps(s);
    s.id = i.id;
    s.x = i.x;
    s.z = i.z;
  }

  return {
    near,
    bursts: (t0, t1, out) => {
      let n = 0;
      for (const s of slots)
        if (s.id !== '' && s.mesh.visible) {
          const from = n;
          n = burstsBetween(s.lay, s.x, s.z, t0, t1, out, n);
          townKeys(s, out, from, n);
        }
      // keep only the bursts the renderer draws (same place budget), in place
      let w = 0;
      for (let i = 0; i < n; i++) if (drawn(out, i, n)) [out[w++], out[i]] = [out[i]!, out[w]!];
      return w;
    },
    setSeed(v) {
      seed = v;
      dirty = true;
    },
    update(dt, x, z, worldSec, night, active, ox, oz, fogK) {
      _dt = Math.min(dt, 0.1);
      lightFogK.value = fogK; // explicit, so it does not depend on beacons.update running first
      const cell = Math.floor(x / CELL) * 65536 + Math.floor(z / CELL); // one number: changes when the boat changes cell
      if (dirty || cell !== cellKey) {
        cellKey = cell;
        dirty = false;
        rebuild(x, z);
      }
      near.active = false;
      let bestD = Infinity;
      // free the slots whose town stopped celebrating or went out of range
      for (const s of slots) {
        if (s.id === '') continue;
        let on = false;
        for (let k = 0; k < cands.length; k++) {
          const c = cands[k]!;
          if (c.island.id === s.id) on = active.includes(c.theme);
        }
        s.ending = !on;
        if (Math.hypot(s.x - x, s.z - z) > VIS_R + 100 || (!on && s.fade <= 0)) release(s);
      }
      for (let k = 0; k < cands.length; k++) {
        const c = cands[k]!,
          i = c.island;
        if (!active.includes(c.theme)) continue;
        const d = Math.hypot(i.x - x, i.z - z);
        if (d > VIS_R) continue;
        const sd = Math.max(0, d - i.r * SHORE);
        if (sd < bestD) {
          bestD = sd;
          near.active = true;
          near.id = i.id;
          near.theme = c.theme;
          near.sound = FESTIVALS[c.theme].sound;
          near.x = i.x;
          near.z = i.z;
          near.dist = sd;
        }
      }
      // fill free slots nearest-first
      for (let q = 0; q < SLOTS; q++) {
        const slot = slots[q]!;
        if (slot.id !== '') continue;
        let pick: IslandData | null = null,
          pd = VIS_R;
        for (let k = 0; k < cands.length; k++) {
          const c = cands[k]!;
          if (!active.includes(c.theme) || taken(c.island.id)) continue;
          const d = Math.hypot(c.island.x - x, c.island.z - z);
          if (d < pd) {
            pd = d;
            pick = c.island;
          }
        }
        if (pick) assign(slot, pick);
      }
      const clock = worldSec % WRAP;
      for (const s of slots) {
        if (s.id === '') continue;
        const d = Math.hypot(s.x - x, s.z - z);
        s.fade = Math.min(1, Math.max(0, s.fade + (s.ending ? -_dt : _dt) / FADE_S));
        s.mesh.visible = d < VIS_R;
        s.props.visible = s.ink.visible = s.mesh.visible;
        s.center.set(s.x - ox, 0, s.z - oz);
        // holders rise out of the ground / water with the festival and sink back at dawn
        const e = s.fade * s.fade * (3 - 2 * s.fade);
        s.props.position.set(s.x - ox, -(1 - e) * 0.6, s.z - oz);
        s.ink.position.copy(s.props.position);
        if (s.movers.length > 0) moveProps(s, clock);
        else s.props.count = s.ink.count = s.lay.np;
        s.uniforms['uClock']!.value = clock;
        s.uniforms['uA']!.value = e * (0.1 + 0.9 * night) * (1 - Math.min(1, Math.max(0, (d - VIS_R + 200) / 200)));
      }
      camX = x;
      camZ = z;
      updateBursts(worldSec, ox, oz);
    },
    dispose() {
      for (const s of slots) {
        scene.remove(s.mesh, s.props, s.ink);
        s.props.dispose();
        s.ink.dispose();
        s.geo.dispose();
        (s.mesh.material as ShaderMaterial).dispose();
      }
      scene.remove(sparks);
      sparkGeo.dispose();
      sparkMat.dispose();
      base.dispose();
      beamGeo.dispose();
      wood.dispose();
      ink.dispose();
    },
  };
}
