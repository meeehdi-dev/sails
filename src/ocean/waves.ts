// PURE (no three import). Gerstner wave table shared by the CPU (boat, camera) and the GPU (water.vert.glsl).
// If you change the maths here, change src/shaders/water.vert.glsl too.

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
WAVES.forEach(([a, len, amp, q], i) => {
  WA.set([Math.cos(a), Math.sin(a), (2 * Math.PI) / len, amp], i * 4);
  WB.set([Math.sqrt((4.0 * 2 * Math.PI) / len), q], i * 2);
});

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

/** Global wave strength (debug slider); mirrored into the uWaveStr uniform. */
export const waveParams = { strength: 1 };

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
export function gerstner(bx: number, bz: number, t: number, out: WaveSample, strength = waveParams.strength, phase?: ArrayLike<number>): void {
  let dx = 0, dz = 0, dy = 0;
  for (let i = 0; i < WAVE_COUNT; i++) {
    const wx = WA[i * 4]!, wz = WA[i * 4 + 1]!, k = WA[i * 4 + 2]!, a = WA[i * 4 + 3]! * strength;
    const omega = WB[i * 2]!, q = WB[i * 2 + 1]!;
    const ph = phase ? k * (wx * bx + wz * bz) + phase[i]! : k * (wx * bx + wz * bz) - omega * t; // GLSL: k*dot(dir,local)+uWP[i]
    const c = Math.cos(ph);
    dx += wx * q * a * c;
    dz += wz * q * a * c;
    dy += a * Math.sin(ph);
  }
  out.dx = dx; out.dz = dz; out.dy = dy;
}

const FIXED_POINT_ITERATIONS = 5;

/** Invert the horizontal displacement for world (x,z) by fixed-point iteration; fills out (bx,bz = rest position). */
export function solveRest(x: number, z: number, t: number, out: WaveSample, strength = waveParams.strength, phase?: ArrayLike<number>): void {
  let bx = x, bz = z;
  for (let i = 0; i < FIXED_POINT_ITERATIONS; i++) {
    gerstner(bx, bz, t, out, strength, phase);
    bx = x - out.dx; bz = z - out.dz;
  }
  gerstner(bx, bz, t, out, strength, phase);
  out.bx = bx; out.bz = bz;
}

const _s = makeWaveSample();
/** Surface height at world (x,z). */
export function waveHeight(x: number, z: number, t: number): number {
  solveRest(x, z, t, _s);
  return _s.dy;
}

/** Same height from local coordinates + the origin phase offsets (what the GPU computes). */
export function waveHeightLocal(lx: number, lz: number, phase: ArrayLike<number>): number {
  solveRest(lx, lz, 0, _s, waveParams.strength, phase);
  return _s.dy;
}
