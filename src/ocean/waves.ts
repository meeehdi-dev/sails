// PURE (no three import). Gerstner wave table shared by the CPU (boat, camera) and the GPU (water.vert.glsl).
// If you change the maths here, change src/shaders/water.vert.glsl too.
import { SHORE } from '../world/shore.ts';

/** [direction angle, wavelength, amplitude, steepness] */
export const WAVES: readonly (readonly [number, number, number, number])[] = [
  [0.35, 30, 0.7, 0.6],
  [1.1, 18, 0.4, 0.6],
  [-0.6, 10, 0.18, 0.6],
  [2.4, 6, 0.08, 0.5],
];
export const WAVE_COUNT = WAVES.length;
/** Max |height| at strength 1. */
export const WAVE_AMP_SUM = WAVES.reduce((s, w) => s + w[2], 0);

/** uWA: per wave (dir.x, dir.z, k, amp). Flat array, three accepts it for vec4[] uniforms. */
export const WA = new Float32Array(WAVE_COUNT * 4);
/** uWB: per wave (omega, steepness). */
export const WB = new Float32Array(WAVE_COUNT * 2);
/** Direction of the dominant (first) wave in the table above. */
const BASE_HEADING = WAVES[0]![0];

/** Rotate the whole set so the dominant swell runs along `angle` (radians); updates WA/WB in place (shared with the GPU uniforms). */
export function setWaveHeading(angle: number): void {
  const rot = angle - BASE_HEADING;
  WAVES.forEach(([a, len, , q], i) => {
    WA[i * 4] = Math.cos(a + rot);
    WA[i * 4 + 1] = Math.sin(a + rot);
    WA[i * 4 + 2] = (2 * Math.PI) / len;
    WA[i * 4 + 3] = WAVES[i]![2];
    WB[i * 2] = Math.sqrt((4.0 * 2 * Math.PI) / len);
    WB[i * 2 + 1] = q;
  });
}
setWaveHeading(BASE_HEADING);

/** uWP: per-wave phase offset of the floating origin, see wavePhase. */
export const WP = new Float32Array(WAVE_COUNT);
const TAU = Math.PI * 2;

/**
 * Per-wave phase offset k*dot(dir, origin) - omega*t (mod 2pi, computed in doubles), so that
 * k*dot(dir, world - origin) + phase equals the world phase k*dot(dir, world) - omega*t at any distance.
 */
export function wavePhase(ox: number, oz: number, t: number, out: { [i: number]: number }): void {
  for (let i = 0; i < WAVE_COUNT; i++) {
    out[i] = (WA[i * 4 + 2]! * (WA[i * 4]! * ox + WA[i * 4 + 1]! * oz) - WB[i * 2]! * t) % TAU;
  }
}

// ---- calm field: wave amplitude multiplier near islands (GLSL mirror: water.vert.glsl, evaluated at the rest position) ----
export const CALM_MAX = 12;
/** Multiplier at the waterline; 1 from CALM_RANGE m off the shore. */
export const CALM_MIN = 0.12;
export const CALM_RANGE = 140;
/** Only islands whose waterline is within this of the boat become sources (calm is 1 beyond CALM_RANGE of their shore). */
const CALM_SELECT = 250;
/** Sources as (x, z, waterline radius): world coordinates (CPU) and local = world - origin (the uCalm uniform, flat vec3[]). */
const CALM_W = new Float64Array(CALM_MAX * 3);
export const CALM_L = new Float32Array(CALM_MAX * 3);
const CALM_D = new Float64Array(CALM_MAX); // selection scratch: distance to the waterline
let calmN = 0;
/** Value for the uCalmN uniform (kept in sync with CALM_L by setCalmSources). */
export const calmCount = (): number => calmN;

/** Keep the nearest (<= CALM_MAX) islands within CALM_SELECT of (cx, cz). `r` is the gen radius. Allocation-free. */
export function setCalmSources(
  islands: readonly { x: number; z: number; r: number }[],
  cx: number,
  cz: number,
  ox: number,
  oz: number,
): void {
  calmN = 0;
  for (let i = 0; i < islands.length; i++) {
    const o = islands[i]!,
      R = o.r * SHORE,
      d = Math.max(0, Math.hypot(cx - o.x, cz - o.z) - R);
    if (d > CALM_SELECT) continue;
    let k: number;
    if (calmN < CALM_MAX) k = calmN++;
    else if (d < CALM_D[CALM_MAX - 1]!) k = CALM_MAX - 1;
    else continue;
    for (; k > 0 && CALM_D[k - 1]! > d; k--) {
      CALM_D[k] = CALM_D[k - 1]!;
      CALM_W.copyWithin(k * 3, (k - 1) * 3, k * 3);
    }
    CALM_D[k] = d;
    CALM_W[k * 3] = o.x;
    CALM_W[k * 3 + 1] = o.z;
    CALM_W[k * 3 + 2] = R;
  }
  for (let k = 0; k < calmN; k++) {
    CALM_L[k * 3] = CALM_W[k * 3]! - ox;
    CALM_L[k * 3 + 1] = CALM_W[k * 3 + 1]! - oz;
    CALM_L[k * 3 + 2] = CALM_W[k * 3 + 2]!;
  }
}

/** Amplitude multiplier in [CALM_MIN, 1] at (x, z): smoothstep on the distance to the nearest waterline circle. `src` = CALM_W (world) or CALM_L (local). */
export function calmAt(x: number, z: number, local = false): number {
  const src = local ? CALM_L : CALM_W;
  let c = 1;
  for (let j = 0; j < calmN; j++) {
    const t = Math.min(
      1,
      Math.max(0, (Math.hypot(x - src[j * 3]!, z - src[j * 3 + 1]!) - src[j * 3 + 2]!) / CALM_RANGE),
    );
    c = Math.min(c, CALM_MIN + (1 - CALM_MIN) * t * t * (3 - 2 * t));
  }
  return c;
}

/** Wave strength: `strength` is the debug slider, `cap` the weather multiplier (<= 1). They compose; main mirrors the product into uWaveStr. */
export const waveParams = { strength: 1, cap: 1 };
/** Effective strength used by the CPU (boat physics, camera) and the GPU. */
export const waveStrength = (): number => waveParams.strength * waveParams.cap;

export interface WaveSample {
  /** Rest position the sample was taken at. */
  bx: number;
  bz: number;
  /** Displacement of that rest position. */
  dx: number;
  dz: number;
  dy: number;
}
export function makeWaveSample(): WaveSample {
  return { bx: 0, bz: 0, dx: 0, dz: 0, dy: 0 };
}

/**
 * Displacement of the surface point whose rest position is (bx,bz). Writes dx,dz,dy into out.
 * Without `phase`, (bx,bz) are world coordinates. With `phase` (from wavePhase), they are local (world - origin) and t is unused.
 */
export function gerstner(
  bx: number,
  bz: number,
  t: number,
  out: WaveSample,
  strength = waveStrength(),
  phase?: ArrayLike<number>,
): void {
  let dx = 0,
    dz = 0,
    dy = 0;
  const calm = calmAt(bx, bz, phase !== undefined); // GLSL: calm at `base`; its (slow) gradient is ignored in the normals
  for (let i = 0; i < WAVE_COUNT; i++) {
    const wx = WA[i * 4]!,
      wz = WA[i * 4 + 1]!,
      k = WA[i * 4 + 2]!,
      a = WA[i * 4 + 3]! * strength * calm;
    const omega = WB[i * 2]!,
      q = WB[i * 2 + 1]!;
    const ph = phase ? k * (wx * bx + wz * bz) + phase[i]! : k * (wx * bx + wz * bz) - omega * t; // GLSL: k*dot(dir,local)+uWP[i]
    const c = Math.cos(ph);
    dx += wx * q * a * c;
    dz += wz * q * a * c;
    dy += a * Math.sin(ph);
  }
  out.dx = dx;
  out.dz = dz;
  out.dy = dy;
}

const FIXED_POINT_ITERATIONS = 5;

/** Invert the horizontal displacement for world (x,z) by fixed-point iteration; fills out (bx,bz = rest position). */
export function solveRest(
  x: number,
  z: number,
  t: number,
  out: WaveSample,
  strength = waveStrength(),
  phase?: ArrayLike<number>,
): void {
  let bx = x,
    bz = z;
  for (let i = 0; i < FIXED_POINT_ITERATIONS; i++) {
    gerstner(bx, bz, t, out, strength, phase);
    bx = x - out.dx;
    bz = z - out.dz;
  }
  gerstner(bx, bz, t, out, strength, phase);
  out.bx = bx;
  out.bz = bz;
}

const _s = makeWaveSample();
/** Surface height at world (x,z). */
export function waveHeight(x: number, z: number, t: number): number {
  solveRest(x, z, t, _s);
  return _s.dy;
}

/** Metres the point is below the wave surface (> 0 = underwater). */
export const depthBelow = (x: number, y: number, z: number, t: number): number => waveHeight(x, z, t) - y;

/** 1 within 90 m of the ocean centre (cx,cz), 0 beyond 190 m, smoothstep between: the GPU height fade (water.vert.glsl). Multiply render-only floaters by it. */
export function farFlat(x: number, z: number, cx: number, cz: number): number {
  const t = Math.min(1, Math.max(0, (Math.hypot(x - cx, z - cz) - 90) / 100));
  return 1 - t * t * (3 - 2 * t);
}

/** Same height from local coordinates + the origin phase offsets (what the GPU computes). */
export function waveHeightLocal(lx: number, lz: number, phase: ArrayLike<number>): number {
  solveRest(lx, lz, 0, _s, waveStrength(), phase);
  return _s.dy;
}
