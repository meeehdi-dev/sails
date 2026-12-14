/** Pure audio state + state → parameter mappings (no Web Audio, no three). */
export interface AudioState {
  /** Boat speed, m/s (may be negative; magnitude is used). */
  speed: number;
  maxSpeed: number;
  /** Vertical heave velocity, m/s. */
  heaveVel: number;
  /** Roll angular velocity, rad/s. */
  rollVel: number;
  /** Wave-strength multiplier at the boat (calmAt): ~0.12 next to an island, 1 offshore. */
  calm: number;
  /** In a quiet moment: beds dip, stochastic sounds thin out. */
  quiet: boolean;
  /** Wave height at the boat, m. */
  waveHeight: number;
  /** 0..1 */
  windStrength: number;
  /** 0 (day) .. 1 (night) */
  night: number;
  x: number;
  y: number;
  z: number;
  /** Boat forward direction on the XZ plane (unit-ish). */
  fx: number;
  fz: number;
}

export function makeAudioState(): AudioState {
  return {
    speed: 0,
    maxSpeed: 7,
    heaveVel: 0,
    rollVel: 0,
    calm: 1,
    quiet: false,
    waveHeight: 0,
    windStrength: 0.5,
    night: 0,
    x: 0,
    y: 0,
    z: 0,
    fx: 0,
    fz: -1,
  };
}

export interface WindParams {
  gain: number;
  bandFreq: number;
  lowFreq: number;
  whistleGain: number;
  whistleFreq: number;
}
export interface WashParams {
  gain: number;
  freq: number;
  lowFreq: number;
}
export interface SeaParams {
  gain: number;
  freq: number;
  swell: number;
}

// --- tunables (adjust by ear) ----------------------------------------------------------------------
/** Max gains per layer on the ambience bus. Sum with the lapping peak (MAX_LAP_GAIN): 0.3+0.05+0.25+0.1+0.15 = 0.85 <= 1. */
export const MAX_WIND_GAIN = 0.3;
export const MAX_WHISTLE_GAIN = 0.05;
export const MAX_WASH_GAIN = 0.25; // hull rush
export const MAX_SEA_GAIN = 0.1; // swell wash
export const MAX_LAP_GAIN = 0.15; // peak of one lapping blip
export const WIND_FLOOR = 0.05; // faint breeze at standstill (fraction of MAX_WIND_GAIN)
export const WIND_TRUE_SHARE = 0.1; // share of the true wind (varies, can be 0 in a calm) in the apparent wind; the rest is boat speed
export const RUSH_EXP = 1.3; // hull rush gain ~ (speed/max)^RUSH_EXP
export const WIND_EXP = 1.5; // wind gain ~ apparent^WIND_EXP
export const LAP_RATE_CALM = 0.5,
  LAP_RATE_OPEN = 1.4,
  LAP_RATE_MAX = 2; // blips/s: still calm water .. open water (+ activity)
export const LAP_QUIET_RATE = 0.4; // lapping rate multiplier in a quiet moment

/** Finite number or 0, then clamped. */
const cl = (v: number, a: number, b: number): number =>
  Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : v > 0 ? b : a;
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const speedFrac = (s: AudioState): number => cl(Math.abs(s.speed) / Math.max(s.maxSpeed, 1e-3), 0, 1);
/** 0 (calm near an island) .. 1 (full swell). */
export const calmNorm = (calm: number): number => cl((calm - 0.12) / 0.88, 0, 1);

/** Apparent wind 0..1: mostly the boat's own speed, plus a little true wind. */
export function apparentWind(s: AudioState): number {
  return cl((1 - WIND_TRUE_SHARE) * speedFrac(s) + WIND_TRUE_SHARE * cl(s.windStrength, 0, 1), 0, 1);
}

export function windParams(s: AudioState, out: WindParams): WindParams {
  const a = apparentWind(s);
  const night = cl(s.night, 0, 1);
  const dim = 1 - 0.3 * night; // calmer, darker at night
  out.gain = MAX_WIND_GAIN * (WIND_FLOOR + (1 - WIND_FLOOR) * a ** WIND_EXP) * (1 - 0.2 * night);
  out.bandFreq = lerp(280, 900, a) * dim;
  out.lowFreq = lerp(1200, 3800, a) * dim;
  const w = cl((a - 0.55) / 0.45, 0, 1);
  out.whistleGain = MAX_WHISTLE_GAIN * w * w * (1 - 0.5 * night);
  out.whistleFreq = lerp(1100, 2200, a) * dim;
  return out;
}

/** Hull rush: 0 at standstill, brighter with speed. */
export function washParams(s: AudioState, out: WashParams): WashParams {
  const sp = speedFrac(s);
  const splash = cl(Math.abs(s.heaveVel) / 2, 0, 1);
  out.gain = MAX_WASH_GAIN * sp ** RUSH_EXP;
  out.freq = lerp(350, 1400, sp) + 300 * splash * sp;
  out.lowFreq = lerp(1500, 4000, sp);
  return out;
}

/** Swell wash: fuller offshore, follows the swell height and its rate of change. */
export function seaParams(s: AudioState, out: SeaParams): SeaParams {
  const h = cl(Math.abs(s.waveHeight) / 1.5, 0, 1),
    r = cl(Math.abs(s.heaveVel) / 1.5, 0, 1);
  const full = lerp(0.35, 1, calmNorm(s.calm));
  out.swell = h;
  out.gain = MAX_SEA_GAIN * full * (0.3 + 0.4 * h + 0.3 * r);
  out.freq = lerp(120, 400, cl(0.6 * h + 0.4 * r, 0, 1) * full);
  return out;
}

/** Hull lapping blips per second: fewer in calm water, more when the boat heaves/rolls. */
export function lapRate(calm: number, activity: number): number {
  const c = calmNorm(calm),
    a = cl(activity, 0, 1);
  return Math.min(LAP_RATE_MAX, lerp(LAP_RATE_CALM, LAP_RATE_OPEN, c) + 0.6 * a * (0.3 + 0.7 * c));
}
/** Boat motion 0..1 for the lapping rate. */
export const lapActivity = (s: AudioState): number =>
  cl((0.6 * Math.abs(s.heaveVel)) / 1.5 + (0.6 * Math.abs(s.rollVel)) / 0.5, 0, 1);
