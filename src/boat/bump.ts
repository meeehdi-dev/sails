// PURE soft boat-vs-boat collision: the local hull circle against remote hull capsules (remote boats are only interpolated, never simulated).
// A cozy bump: the local boat is eased out of the overlap and loses a little speed when heading into the other boat. No damage.
import { HULL_R, type BoatState } from './physics.ts';

/** A remote boat's hull: centre and yaw. */
export interface Hull {
  x: number;
  z: number;
  yaw: number;
}
/** Half the length of the remote capsule's spine (m) and its radius: the model is 4.5 m long. */
export const HULL_HALF = 1.1,
  OTHER_R = 1;
const PUSH = 8, // 1/s: share of the overlap removed per second
  DRAG = 1.5; // 1/s: speed lost per second while pressing in, scaled by how head-on it is

/** One fixed step: push `s` out of every hull in `others` (first `n` entries). Returns the largest inward closing speed (m/s, 0 when nothing touched or not closing). */
export function bumpBoats(s: BoatState, others: readonly Hull[], n: number, dt: number): number {
  let impact = 0;
  const min = HULL_R + OTHER_R,
    k = Math.min(1, PUSH * dt);
  for (let i = 0; i < n; i++) {
    const o = others[i]!,
      ax = -Math.sin(o.yaw) * HULL_HALF, // spine runs along the boat's forward (-sin, -cos)
      az = -Math.cos(o.yaw) * HULL_HALF,
      ex = 2 * ax,
      ez = 2 * az,
      // closest point on the spine segment (o - a .. o + a) to the boat
      px = s.x - (o.x - ax),
      pz = s.z - (o.z - az),
      t = Math.min(1, Math.max(0, (px * ex + pz * ez) / (ex * ex + ez * ez))),
      dx = s.x - (o.x - ax + ex * t),
      dz = s.z - (o.z - az + ez * t),
      d2 = dx * dx + dz * dz;
    if (d2 >= min * min) continue;
    const d = Math.sqrt(d2),
      // dead centre: shove sideways of the other boat so the result is still deterministic
      nx = d > 1e-6 ? dx / d : Math.cos(o.yaw),
      nz = d > 1e-6 ? dz / d : -Math.sin(o.yaw);
    s.x += nx * (min - d) * k;
    s.z += nz * (min - d) * k;
    const into = -Math.sin(s.yaw) * nx * Math.sign(s.speed) + -Math.cos(s.yaw) * nz * Math.sign(s.speed); // heading . normal, in the travel direction
    if (into < 0) {
      impact = Math.max(impact, -into * Math.abs(s.speed));
      s.speed *= 1 + into * DRAG * dt;
      s.slip *= 1 + into * DRAG * dt;
    }
  }
  return impact;
}
