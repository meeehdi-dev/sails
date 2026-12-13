// Buffered interpolation of one remote boat: pure, allocation-free after construction.
// Fixes arrive at ~5 Hz stamped with the server time; we render DELAY_MS in the past so there are almost always two to blend.

/** How far behind the newest possible fix the boat is drawn. */
export const DELAY_MS = 200;
/** Past the newest fix we keep gliding along its heading for at most this long, then hold. */
const EXTRAPOLATE_MS = 300;
const CAP = 8;

export interface Pose {
  x: number;
  z: number;
  yaw: number;
  speed: number;
}

export interface Track {
  t: Float64Array;
  x: Float64Array;
  z: Float64Array;
  yaw: Float64Array;
  speed: Float64Array;
  /** Newest index, and how many are stored. */
  head: number;
  n: number;
  /** Smallest (arrival - server time) seen: the clock offset plus the best-case latency. */
  lag: number;
}

export const createTrack = (): Track => ({
  t: new Float64Array(CAP),
  x: new Float64Array(CAP),
  z: new Float64Array(CAP),
  yaw: new Float64Array(CAP),
  speed: new Float64Array(CAP),
  head: -1,
  n: 0,
  lag: Infinity,
});

/** Shortest signed angle from a to b. */
export const angleDiff = (a: number, b: number): number => {
  const d = (b - a) % (Math.PI * 2);
  return d > Math.PI ? d - Math.PI * 2 : d < -Math.PI ? d + Math.PI * 2 : d;
};

/** Adds a fix stamped `t` (server ms) that arrived at local time `nowMs`. Old or repeated stamps are ignored. */
export function pushFix(tr: Track, t: number, x: number, z: number, yaw: number, speed: number, nowMs: number): void {
  if (tr.n > 0 && t <= tr.t[tr.head]!) return;
  tr.lag = Math.min(tr.lag, nowMs - t);
  tr.head = (tr.head + 1) % CAP;
  tr.n = Math.min(CAP, tr.n + 1);
  tr.t[tr.head] = t;
  tr.x[tr.head] = x;
  tr.z[tr.head] = z;
  tr.yaw[tr.head] = yaw;
  tr.speed[tr.head] = speed;
}

/** Writes the pose to draw at local time `nowMs` into `out`. False while the track is empty. */
export function sampleTrack(tr: Track, nowMs: number, out: Pose): boolean {
  if (tr.n === 0) return false;
  const rt = nowMs - tr.lag - DELAY_MS;
  // walk back from the newest to the first fix at or before rt
  let b = tr.head;
  for (let k = 0; k < tr.n - 1 && tr.t[b]! > rt; k++) b = (b + CAP - 1) % CAP;
  if (tr.t[b]! >= rt) {
    // older than everything we have: hold the oldest
    out.x = tr.x[b]!;
    out.z = tr.z[b]!;
    out.yaw = tr.yaw[b]!;
    out.speed = tr.speed[b]!;
    return true;
  }
  if (b === tr.head) {
    const dt = Math.min(rt - tr.t[b]!, EXTRAPOLATE_MS) / 1000,
      yaw = tr.yaw[b]!,
      sp = tr.speed[b]!;
    out.x = tr.x[b]! - Math.sin(yaw) * sp * dt;
    out.z = tr.z[b]! - Math.cos(yaw) * sp * dt;
    out.yaw = yaw;
    out.speed = sp;
    return true;
  }
  const a = (b + 1) % CAP, // the next newer fix
    u = (rt - tr.t[b]!) / (tr.t[a]! - tr.t[b]!);
  out.x = tr.x[b]! + (tr.x[a]! - tr.x[b]!) * u;
  out.z = tr.z[b]! + (tr.z[a]! - tr.z[b]!) * u;
  out.yaw = tr.yaw[b]! + angleDiff(tr.yaw[b]!, tr.yaw[a]!) * u;
  out.speed = tr.speed[b]! + (tr.speed[a]! - tr.speed[b]!) * u;
  return true;
}
