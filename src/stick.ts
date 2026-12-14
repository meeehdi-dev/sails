// Pure on-screen joystick maths: stick vector -> target heading -> steer / throttle. No DOM, no three.
export const DEAD = 0.18;
const STEER_GAIN = 1.5;
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));

/** Radial dead zone, rescaled so the output still reaches 0 and 1. */
export const dead = (v: number, d: number): number => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));

export interface StickVec {
  x: number;
  y: number;
  mag: number;
}
/** Offset from the ring centre (px, y down) -> unit direction * dead-zoned magnitude (0..1). */
export function stickVector(dx: number, dy: number, radius: number, out: StickVec): void {
  const h = Math.hypot(dx, dy);
  const m = Math.min(1, h / radius);
  out.mag = m < DEAD ? 0 : (m - DEAD) / (1 - DEAD);
  out.x = h === 0 ? 0 : (dx / h) * out.mag;
  out.y = h === 0 ? 0 : (dy / h) * out.mag;
}

/** World yaw the stick points at, given the yaw the camera looks along (screen up = viewYaw). */
export const stickHeading = (x: number, y: number, viewYaw: number): number => viewYaw - Math.atan2(x, -y);

/** Steer (-1..1, + = left) that turns `yaw` toward `target` the short way. */
export function steerToward(target: number, yaw: number): number {
  const err = Math.atan2(Math.sin(target - yaw), Math.cos(target - yaw));
  return clamp(err * STEER_GAIN, -1, 1);
}

/** Throttle input (-1..1) that moves the throttle setting to `want`. */
export const throttleToward = (want: number, current: number): number => clamp((want - current) * 4, -1, 1);
