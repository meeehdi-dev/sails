// PURE floating origin. The sim keeps world doubles; rendering uses local = world - origin.
// The origin is always a multiple of REBASE, which the shader noise periods divide (see noise.glsl).
export const REBASE = 4096;

export interface Origin {
  x: number;
  z: number;
}
export interface Shift {
  x: number;
  z: number;
}

const snap = (v: number): number => Math.round(v / REBASE) * REBASE + 0; // + 0: no -0

export function createOrigin(x = 0, z = 0): Origin {
  return { x: snap(x), z: snap(z) };
}

/** Jump the origin next to (x, z) (teleport). */
export function recenter(o: Origin, x: number, z: number): void {
  o.x = snap(x);
  o.z = snap(z);
}

/** Re-snap an axis when the point is more than REBASE away. Writes the origin delta into `shift`; true if it moved. */
export function rebase(o: Origin, x: number, z: number, shift: Shift): boolean {
  shift.x = 0;
  shift.z = 0;
  if (Math.abs(x - o.x) > REBASE) {
    shift.x = snap(x) - o.x;
    o.x += shift.x;
  }
  if (Math.abs(z - o.z) > REBASE) {
    shift.z = snap(z) - o.z;
    o.z += shift.z;
  }
  return shift.x !== 0 || shift.z !== 0;
}
