/** Pure audio state + state → parameter mappings (no Web Audio, no three). */
export interface AudioState {
  /** Boat speed, m/s (may be negative; magnitude is used). */
  speed: number;
  maxSpeed: number;
  /** Vertical heave velocity, m/s. */
  heaveVel: number;
  /** Wave height at the boat, m. */
  waveHeight: number;
  /** 0..1 */
  windStrength: number;
  /** 0 (day) .. 1 (night) */
  night: number;
  x: number; y: number; z: number;
  /** Boat forward direction on the XZ plane (unit-ish). */
  fx: number; fz: number;
}

export function makeAudioState(): AudioState {
  return { speed: 0, maxSpeed: 7, heaveVel: 0, waveHeight: 0, windStrength: 0.5, night: 0, x: 0, y: 0, z: 0, fx: 0, fz: -1 };
}

export interface WindParams { gain: number; bandFreq: number; lowFreq: number; whistleGain: number; whistleFreq: number }
export interface WashParams { gain: number; freq: number }
export interface SeaParams { gain: number; freq: number; swell: number }

/** Max gains per layer; their sum (0.65) bounds the ambience bus. */
export const MAX_WIND_GAIN = 0.3;
export const MAX_WHISTLE_GAIN = 0.05;
export const MAX_WASH_GAIN = 0.25;
export const MAX_SEA_GAIN = 0.07; // the sampled sea beds lead (ambience.ts); this is just a low rumble under them

/** Finite number or 0, then clamped. */
const cl = (v: number, a: number, b: number): number => (Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : v > 0 ? b : a);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Apparent wind 0..1: boat speed plus true wind. */
export function apparentWind(s: AudioState): number {
  const sp = cl(Math.abs(s.speed) / Math.max(s.maxSpeed, 1e-3), 0, 1);
  return cl(0.2 + 0.45 * sp + 0.55 * cl(s.windStrength, 0, 1), 0, 1);
}

export function windParams(s: AudioState, out: WindParams): WindParams {
  const a = apparentWind(s);
  const night = cl(s.night, 0, 1);
  const dim = 1 - 0.3 * night; // calmer, darker at night
  out.gain = MAX_WIND_GAIN * (0.15 + 0.85 * a * a) * (1 - 0.2 * night);
  out.bandFreq = lerp(280, 900, a) * dim;
  out.lowFreq = lerp(1200, 3800, a) * dim;
  const w = cl((a - 0.55) / 0.45, 0, 1);
  out.whistleGain = MAX_WHISTLE_GAIN * w * w * (1 - 0.5 * night);
  out.whistleFreq = lerp(1100, 2200, a) * dim;
  return out;
}

export function washParams(s: AudioState, out: WashParams): WashParams {
  const sp = cl(Math.abs(s.speed) / Math.max(s.maxSpeed, 1e-3), 0, 1);
  const splash = cl(Math.abs(s.heaveVel) / 2, 0, 1);
  out.gain = MAX_WASH_GAIN * cl(0.05 + 0.7 * sp * sp + 0.25 * splash * (0.3 + 0.7 * sp), 0, 1) * (s.speed === 0 ? 0.2 : 1);
  out.freq = lerp(350, 1400, sp) + 500 * splash;
  return out;
}

export function seaParams(s: AudioState, out: SeaParams): SeaParams {
  const h = cl(Math.abs(s.waveHeight) / 1.5, 0, 1);
  out.swell = h;
  out.gain = MAX_SEA_GAIN * (0.45 + 0.55 * h);
  out.freq = lerp(180, 420, h);
  return out;
}
