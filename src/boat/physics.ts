import { smooth } from '../world/rng.ts';
import { alongWind, windAt, type Wind } from '../world/wind.ts';

// PURE boat simulation. Local forward is -Z. Call stepBoat at a fixed rate.
export interface BoatState {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  /** Sideways speed (m/s, + = local +X): kicked out by turns, killed by the keel. */
  slip: number;
  yawRate: number;
  throttle: number;
  steer: number;
  heave: number;
  heaveV: number;
  pitch: number;
  pitchV: number;
  roll: number;
  rollV: number;
  sailPhi: number;
  belly: number;
  /** Sail hoist 0..1 (follows the throttle at a constant rate; 0 when stopped or reversing). */
  hoist: number;
  /** True for sail boats: wind trims speed by point of sail. False (motor boats) keeps the old downwind bonus. */
  sails: boolean;
  /** Simulation time, advanced by stepBoat. */
  t: number;
  /** World-clock seconds (shared by all players): the caller sets it each frame, stepBoat advances it. Drives the wind. */
  worldSec: number;
  /** Anchor down: the boat stops, ignores steering, drops the sail and weathervanes bow-into-wind. Any throttle input raises it. */
  anchored: boolean;
}
export interface BoatInput {
  /** -1..1 (S..W): changes the throttle setting. */
  throttle: number;
  /** -1..1, + = turn left (A). */
  steer: number;
}
/** Island collision circle: centre and radius including the sand ring. */
export interface Circle {
  x: number;
  z: number;
  r: number;
}
export type HeightFn = (x: number, z: number, t: number) => number;

/** Full-throttle speed with no tailwind. Sail boats trade speed by point of sail (never above 1 + strength); motor boats only gain from a tailwind. */
const CRUISE = 7.5;
/** Downwind top speed (2x cruise at full wind strength); also normalises audio/spray/wake. */
export const MAX_SPEED = 2 * CRUISE;
/** Lowest throttle setting: holding S past 0 backs the boat slowly (REVERSE * CRUISE = -1.5 m/s). */
export const REVERSE = -0.2;
// sailDrive keypoints: [along, drive]. Irons < 0, close-hauled 0, beam 0.9, broad reach peak 1, dead run 0.7.
const DRIVE_A = [-1, -0.7, 0, 0.4, 1];
const DRIVE_V = [-0.25, 0, 0.9, 1, 0.7];
/** Sail drive (<= 1) by how much the boat runs with the wind: along = 1 downwind, -1 upwind. */
export function sailDrive(along: number): number {
  const a = clamp(along, -1, 1);
  let i = 0;
  while (i < DRIVE_A.length - 2 && a > DRIVE_A[i + 1]!) i++;
  const u = smooth(DRIVE_A[i]!, DRIVE_A[i + 1]!, a);
  return DRIVE_V[i]! + (DRIVE_V[i + 1]! - DRIVE_V[i]!) * u;
}

/**
 * Boom angle (rad, + = toward local +X) for wind blowing toward (lx, lz) in boat space (unit, calm factor not applied):
 * leeward side, ~0.2 close-hauled, ~0.8 beam, ~1.4 dead run. Near a dead run the side of `cur` (current angle) is kept so it doesn't flicker.
 */
export function trimTarget(lx: number, lz: number, cur = 0): number {
  const a = Math.acos(clamp(lz, -1, 1)); // wind's angle off the bow
  const mag =
    a < Math.PI / 4
      ? 0.2
      : a < Math.PI / 2
        ? 0.2 + ((a - Math.PI / 4) / (Math.PI / 4)) * 0.6
        : 0.8 + ((a - Math.PI / 2) / (Math.PI / 2)) * 0.6;
  const side = Math.abs(lx) < 0.15 && cur !== 0 ? Math.sign(cur) : lx < 0 ? -1 : 1;
  return side * mag;
}
const wind: Wind = { x: 0, z: 0, strength: 0 };
/** Hull radius used against island circles. */
export const HULL_R = 1.2;
const HP_X = [0, 0, -0.8, 0.8];
const HP_Z = [-2.2, 1.6, 0, 0]; // bow, stern, port, starboard (local)
const hh = [0, 0, 0, 0];

export function createBoat(x = 0, z = 0, yaw = 0): BoatState {
  return {
    x,
    z,
    yaw,
    speed: 0,
    slip: 0,
    yawRate: 0,
    throttle: 0,
    steer: 0,
    heave: 0,
    heaveV: 0,
    pitch: 0,
    pitchV: 0,
    roll: 0,
    rollV: 0,
    sailPhi: 0.5,
    belly: 0,
    hoist: 0,
    sails: true,
    t: 0,
    worldSec: 0,
    anchored: false,
  };
}

/** Sail hoist change per second. */
const HOIST_RATE = 0.8;
/** Extra exponential speed/slip decay per second while anchored. */
const ANCHOR_DRAG = 1.2;
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));

/** Snaps the sail state to what stepBoat converges to at the current throttle, yaw and `worldSec` (debug starts). */
export function settleSails(s: BoatState): void {
  windAt(s.worldSec, wind);
  const sy = Math.sin(s.yaw),
    cy = Math.cos(s.yaw);
  s.sailPhi = trimTarget(wind.x * cy - wind.z * sy, wind.x * sy + wind.z * cy) * smooth(0, 0.3, wind.strength);
  s.hoist = clamp(s.throttle, 0, 1);
}

export function stepBoat(
  s: BoatState,
  input: BoatInput,
  dt: number,
  height: HeightFn,
  islands?: readonly Circle[],
): number {
  const t = s.t;
  if (s.anchored && input.throttle !== 0) s.anchored = false;
  if (s.anchored) s.throttle = 0;
  else s.throttle = clamp(s.throttle + input.throttle * 0.5 * dt, REVERSE, 1);
  s.steer += ((s.anchored ? 0 : input.steer + 0.04 * Math.sin(t * 0.2)) - s.steer) * (1 - Math.exp(-dt * 3));

  const sy = Math.sin(s.yaw),
    cy = Math.cos(s.yaw);
  windAt(s.worldSec, wind);
  const wx = wind.x,
    wz = wind.z; // direction the wind blows toward
  const k = smooth(0, 0.3, wind.strength); // calm: sail hangs centred and slack
  const lx = wx * cy - wz * sy; // wind in boat space (unscaled; k applied at use sites)
  const lz = wx * sy + wz * cy;
  const along = alongWind(s.yaw, wind);
  const dh = clamp(s.throttle, 0, 1) - s.hoist; // constant rate: the sail tracks the throttle and arrives exactly
  s.hoist += clamp(dh, -HOIST_RATE * dt, HOIST_RATE * dt);
  const gain = s.sails ? wind.strength * k * sailDrive(along) * s.hoist : Math.max(0, along) * wind.strength;
  const target = s.throttle > 0 ? Math.min(MAX_SPEED, s.throttle * CRUISE * (1 + gain)) : s.throttle * CRUISE;
  s.speed += (target - s.speed) * (1 - Math.exp(-dt * (Math.abs(target) > Math.abs(s.speed) ? 0.5 : 0.8)));
  s.speed *= 1 - Math.abs(s.yawRate) * 0.15 * dt; // turns cost speed
  s.speed -= Math.sin(s.pitch) * 2 * dt * Math.min(1, Math.abs(s.speed) / 2); // surf: pitch > 0 is bow up, so downhill (< 0) speeds up; no push on a stopped boat
  let yawTarget = s.steer * 0.7 * (0.3 + 0.7 * Math.min(Math.abs(s.speed) / 3, 1));
  if (s.anchored) {
    // Bow into the wind: forward (-sin yaw, -cos yaw) = -wind, so the upwind yaw is atan2(wx, wz). Faded out in a calm.
    const diff = Math.atan2(wx, wz) - s.yaw;
    yawTarget = clamp(Math.atan2(Math.sin(diff), Math.cos(diff)) * 0.3, -0.25, 0.25) * k;
    s.speed *= Math.exp(-ANCHOR_DRAG * dt);
    s.slip *= Math.exp(-ANCHOR_DRAG * dt);
  }
  s.yawRate += (yawTarget - s.yawRate) * (1 - Math.exp(-dt * 1.5));
  s.yaw += s.yawRate * dt;
  s.slip += s.speed * s.yawRate * 0.4 * dt; // momentum carries the hull to the outside of the turn
  s.slip *= Math.exp(-2.5 * dt); // keel grip
  s.x += Math.cos(s.yaw) * s.slip * dt - Math.sin(s.yaw) * s.speed * dt;
  s.z -= Math.sin(s.yaw) * s.slip * dt + Math.cos(s.yaw) * s.speed * dt;
  let impact = 0;
  if (islands) for (let i = 0; i < islands.length; i++) impact = Math.max(impact, collide(s, islands[i]!, dt));

  // Boom swings to leeward and billows with lateral wind.
  s.sailPhi += (trimTarget(lx, lz, s.sailPhi) * k - s.sailPhi) * (1 - Math.exp(-dt * 1.2));
  const lateral =
    clamp((lx * Math.cos(s.sailPhi) - lz * Math.sin(s.sailPhi)) * k, -1, 1) *
    (0.5 + 0.5 * Math.max(0, s.throttle)) *
    s.hoist;
  s.belly += (lateral - s.belly) * (1 - Math.exp(-dt * 2));

  // Wave sampling at four hull points -> heave / pitch / roll targets, then springs.
  const c = Math.cos(s.yaw),
    sn = Math.sin(s.yaw);
  for (let i = 0; i < 4; i++) hh[i] = height(s.x + HP_X[i]! * c + HP_Z[i]! * sn, s.z - HP_X[i]! * sn + HP_Z[i]! * c, t);
  const heaveT = (hh[0]! + hh[1]! + hh[2]! + hh[3]!) / 4;
  const pitchT = Math.atan2(hh[0]! - hh[1]!, 3.8) * 0.9;
  const rollT =
    Math.atan2(hh[3]! - hh[2]!, 1.6) * 0.9 +
    s.yawRate * clamp(s.speed, -CRUISE, CRUISE) * 0.05 -
    lx * k * 0.12 * (0.4 + Math.max(0, s.throttle));
  // semi-implicit Euler springs: v += (k(target-x) - c v) dt; x += v dt
  s.heaveV += (30 * (heaveT - s.heave) - 6 * s.heaveV) * dt;
  s.heave += s.heaveV * dt;
  s.pitchV += (25 * (pitchT - s.pitch) - 5 * s.pitchV) * dt;
  s.pitch += s.pitchV * dt;
  s.rollV += (18 * (rollT - s.roll) - 4 * s.rollV) * dt;
  s.roll += s.rollV * dt;
  s.t += dt;
  s.worldSec += dt;
  return impact; // m/s into the shore this step (0 when clear)
}

/** Push the hull out of a circle and drop the inward velocity, so the boat slides along the shore. */
function collide(s: BoatState, c: Circle, dt: number): number {
  const dx = s.x - c.x,
    dz = s.z - c.z,
    min = c.r + HULL_R,
    d2 = dx * dx + dz * dz;
  if (d2 >= min * min) return 0;
  const d = Math.sqrt(d2),
    nx = d > 1e-6 ? dx / d : 1,
    nz = d > 1e-6 ? dz / d : 0;
  s.x = c.x + nx * min;
  s.z = c.z + nz * min;
  const fx = -Math.sin(s.yaw),
    fz = -Math.cos(s.yaw),
    into = fx * nx + fz * nz; // heading . outward normal
  if (into >= 0) return 0;
  const impact = Math.max(0, -into * s.speed); // inward speed before the bleed
  // Slide: turn the heading toward the shore tangent and bleed speed in proportion to how head-on the hit is.
  const sgn = fx * -nz + fz * nx >= 0 ? 1 : -1,
    tx = -nz * sgn,
    tz = nx * sgn;
  const diff = Math.atan2(-tx, -tz) - s.yaw;
  s.yaw += Math.atan2(Math.sin(diff), Math.cos(diff)) * Math.min(1, 4 * dt);
  s.speed *= 1 + into * 0.9 * dt;
  s.slip *= 1 + into * 0.9 * dt;
  return impact;
}
