// PURE boat simulation. Local forward is -Z. Call stepBoat at a fixed rate.
export interface BoatState {
  x: number; z: number; yaw: number; speed: number; yawRate: number;
  throttle: number; steer: number;
  heave: number; heaveV: number; pitch: number; pitchV: number; roll: number; rollV: number;
  sailPhi: number; belly: number;
  /** Simulation time, advanced by stepBoat. */
  t: number;
}
export interface BoatInput {
  /** -1..1 (S..W): changes the throttle setting. */
  throttle: number;
  /** -1..1, + = turn left (A). */
  steer: number;
}
export type HeightFn = (x: number, z: number, t: number) => number;

export const MAX_SPEED = 7;
const HP_X = [0, 0, -0.8, 0.8];
const HP_Z = [-2.2, 1.6, 0, 0]; // bow, stern, port, starboard (local)
const hh = [0, 0, 0, 0];

export function createBoat(x = 0, z = 0, yaw = 0): BoatState {
  return {
    x, z, yaw, speed: 0, yawRate: 0, throttle: 0.15, steer: 0,
    heave: 0, heaveV: 0, pitch: 0, pitchV: 0, roll: 0, rollV: 0, sailPhi: 0.5, belly: 0, t: 0,
  };
}

const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));

export function stepBoat(s: BoatState, input: BoatInput, dt: number, height: HeightFn): void {
  const t = s.t;
  s.throttle = clamp(s.throttle + input.throttle * 0.5 * dt, 0, 1);
  s.steer += (input.steer + 0.04 * Math.sin(t * 0.2) - s.steer) * (1 - Math.exp(-dt * 3));

  const sy = Math.sin(s.yaw), cy = Math.cos(s.yaw);
  const windA = 0.6 + 0.3 * Math.sin(t * 0.02), wx = Math.cos(windA), wz = Math.sin(windA); // direction the wind blows toward
  const lx = wx * cy - wz * sy; // wind in boat space
  const lz = wx * sy + wz * cy;
  const along = -sy * wx - cy * wz;
  const target = s.throttle * MAX_SPEED * clamp(0.65 + 0.35 * along, 0.3, 1);
  s.speed += (target - s.speed) * (1 - Math.exp(-dt * 0.5));
  s.yawRate += (s.steer * 0.7 * (0.3 + 0.7 * Math.min(s.speed / 3, 1)) - s.yawRate) * (1 - Math.exp(-dt * 1.5));
  s.yaw += s.yawRate * dt;
  s.x -= Math.sin(s.yaw) * s.speed * dt;
  s.z -= Math.cos(s.yaw) * s.speed * dt;

  // Sail trims to the wind and billows with lateral wind.
  s.sailPhi += (clamp(Math.atan2(lx, lz) * 0.6, -1.1, 1.1) - s.sailPhi) * (1 - Math.exp(-dt * 1.2));
  const lateral = clamp(lx * Math.cos(s.sailPhi) - lz * Math.sin(s.sailPhi), -1, 1) * (0.5 + 0.5 * s.throttle);
  s.belly += (lateral - s.belly) * (1 - Math.exp(-dt * 2));

  // Wave sampling at four hull points -> heave / pitch / roll targets, then springs.
  const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
  for (let i = 0; i < 4; i++) hh[i] = height(s.x + HP_X[i]! * c + HP_Z[i]! * sn, s.z - HP_X[i]! * sn + HP_Z[i]! * c, t);
  const heaveT = (hh[0]! + hh[1]! + hh[2]! + hh[3]!) / 4;
  const pitchT = Math.atan2(hh[0]! - hh[1]!, 3.8) * 0.9;
  const rollT = Math.atan2(hh[3]! - hh[2]!, 1.6) * 0.9 + s.yawRate * s.speed * 0.05 - lx * 0.12 * (0.4 + s.throttle);
  // semi-implicit Euler springs: v += (k(target-x) - c v) dt; x += v dt
  s.heaveV += (30 * (heaveT - s.heave) - 6 * s.heaveV) * dt; s.heave += s.heaveV * dt;
  s.pitchV += (25 * (pitchT - s.pitch) - 5 * s.pitchV) * dt; s.pitch += s.pitchV * dt;
  s.rollV += (18 * (rollT - s.roll) - 4 * s.rollV) * dt; s.roll += s.rollV * dt;
  s.t += dt;
}
