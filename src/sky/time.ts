// PURE: hour of day -> sun/moon directions, light colors and palettes (RGB 0..1, display space).
export type Vec3 = [number, number, number];

export interface Environment {
  sunDir: Vec3;
  moonDir: Vec3;
  /** Light colors already multiplied by intensity (the uSunCol / uMoonCol uniforms). */
  sunCol: Vec3;
  moonCol: Vec3;
  sunIntensity: number;
  moonIntensity: number;
  /** 0..1 lunar phase (0 new, 0.5 full) and the lit fraction it gives (0..1). */
  moonPhase: number;
  moonIllum: number;
  zenith: Vec3;
  /** Horizon color, also the fog color. */
  fog: Vec3;
  ambient: Vec3;
  stars: number;
  /** 0 in daylight, 1 at night: how visible the lamp pool is. */
  lampFade: number;
  /** Unit vector toward the light that casts shadows: whichever of sun/moon is higher. */
  shadowDir: Vec3;
  /** 1 when that light is the moon. */
  shadowMoon: number;
  /** 0..1, fades to 0 as the light nears the horizon (no long shadows, no pop at the sun/moon hand-over). */
  shadowStrength: number;
}

export function makeEnvironment(): Environment {
  return {
    sunDir: [0, 1, 0],
    moonDir: [0, -1, 0],
    sunCol: [0, 0, 0],
    moonCol: [0, 0, 0],
    sunIntensity: 0,
    moonIntensity: 0,
    moonPhase: 0.5,
    moonIllum: 1,
    zenith: [0, 0, 0],
    fog: [0, 0, 0],
    ambient: [0, 0, 0],
    stars: 0,
    lampFade: 1,
    shadowDir: [0, 1, 0],
    shadowMoon: 0,
    shadowStrength: 0,
  };
}

const hex = (h: number): Vec3 => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
/** Same as THREE.MathUtils.smoothstep(x, min, max). */
export function smoothstep(x: number, min: number, max: number): number {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * (3 - 2 * t);
}

// Palettes indexed by sun elevation (sin of altitude).
const SKY_E = [-0.3, -0.12, 0, 0.12, 0.4];
const ZEN = [0x070b24, 0x131a45, 0x3a4a8f, 0x4f8ad0, 0x3c82dc].map(hex);
const HOR = [0x182650, 0x4b3f78, 0xf08a5a, 0xf7c090, 0xaee0f2].map(hex);
const AMB: Vec3[] = [
  [0.16, 0.2, 0.34],
  [0.28, 0.26, 0.42],
  [0.5, 0.42, 0.5],
  [0.6, 0.58, 0.66],
  [0.62, 0.7, 0.8],
];
const ORANGE: Vec3 = [1, 0.55, 0.3];
const WARM: Vec3 = [1, 0.95, 0.85];

function palette(arr: readonly Vec3[], e: number, out: Vec3): void {
  let i = 0;
  while (i < 3 && e > SKY_E[i + 1]!) i++;
  const t = clamp((e - SKY_E[i]!) / (SKY_E[i + 1]! - SKY_E[i]!), 0, 1);
  const a = arr[i]!,
    b = arr[i + 1]!;
  for (let k = 0; k < 3; k++) out[k] = a[k]! + (b[k]! - a[k]!) * t;
}

function norm(out: Vec3, x: number, y: number, z: number): void {
  const l = Math.hypot(x, y, z);
  out[0] = x / l;
  out[1] = y / l;
  out[2] = z / l;
}

/** Fill `out` for the given hour (wraps at 24) and moon phase (0 new, 0.5 full). */
export function computeEnvironment(hour: number, out: Environment, moonPhase = 0.5): void {
  const h = ((hour % 24) + 24) % 24;
  const a = ((h - 6) / 24) * Math.PI * 2;
  norm(out.sunDir, Math.cos(a), Math.sin(a), -0.45);
  norm(out.moonDir, -Math.cos(a) * 0.95, -Math.sin(a), -0.3);
  const e = out.sunDir[1];
  const t = smoothstep(e, 0, 0.35);
  out.sunIntensity = 0.95 * smoothstep(e, -0.08, 0.15);
  out.moonPhase = moonPhase;
  out.moonIllum = (1 - Math.cos(moonPhase * Math.PI * 2)) / 2;
  out.moonIntensity = 0.75 * (0.15 + 0.85 * out.moonIllum) * smoothstep(out.moonDir[1], -0.08, 0.15);
  for (let k = 0; k < 3; k++) {
    out.sunCol[k] = (ORANGE[k]! + (WARM[k]! - ORANGE[k]!) * t) * out.sunIntensity;
  }
  out.moonCol[0] = (0x8f / 255) * out.moonIntensity;
  out.moonCol[1] = (0xa8 / 255) * out.moonIntensity;
  out.moonCol[2] = 1 * out.moonIntensity;
  palette(ZEN, e, out.zenith);
  palette(HOR, e, out.fog);
  palette(AMB, e, out.ambient);
  out.stars = smoothstep(-e, -0.05, 0.15);
  out.lampFade = 1 - smoothstep(e, -0.12, 0.08);
  const moon = out.moonDir[1] > e,
    d = moon ? out.moonDir : out.sunDir;
  out.shadowDir[0] = d[0];
  out.shadowDir[1] = d[1];
  out.shadowDir[2] = d[2];
  out.shadowMoon = moon ? 1 : 0;
  out.shadowStrength = (moon ? 0.5 : 0.85) * smoothstep(d[1], 0.1, 0.34); // ~6 deg: 0, ~20 deg: full
}
