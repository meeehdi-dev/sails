// PURE dock magnetism: a boat that is nearly stopped near a city dock, roughly parallel to it, eases into a parked spot alongside
// (position + yaw) and stays there until any throttle input. Runs once per fixed physics step after `stepBoat`, so it is deterministic.
import { DOCK_HALF_W, type Dock } from '../world/decor.ts';

/** The pull starts within this distance (m) of the spot, below MOOR_SPEED (m/s), and within MOOR_ALIGN (rad) of the dock's axis. */
export const MOOR_RANGE = 12,
  MOOR_SPEED = 1,
  MOOR_ALIGN = 0.9;
/** The spot sits this far (m) along the dock from its centre (toward the tip) and out from its axis: clear of the dock's bump circles. */
export const MOOR_ALONG = 3.5,
  MOOR_LAT = DOCK_HALF_W + 2;
const EASE = 1.6, // 1/s: how fast the boat glides in
  RELEASE_SPEED = 1.5; // faster than this, or farther than 1.3 x range, re-arms a released boat

export interface MoorSpot {
  x: number;
  z: number;
  yaw: number;
}
export interface Moor {
  /** Gliding into / resting at the spot. */
  held: boolean;
  /** Released by the player: no new pull until the boat has moved off. */
  latched: boolean;
}
export const createMoor = (): Moor => ({ held: false, latched: false });

/** The boat's yaw when it heads along the dock's axis toward the sea (forward is -sin, -cos). */
const seaward = (dock: Dock): number => dock.yaw + Math.PI;
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** The parking spot on the side of the dock the boat is on, facing whichever way along the dock is nearer its heading. Writes `out`. */
export function moorSpot(dock: Dock, bx: number, bz: number, byaw: number, out: MoorSpot): MoorSpot {
  const sx = Math.sin(dock.yaw),
    sz = Math.cos(dock.yaw),
    side = (bx - dock.x) * sz - (bz - dock.z) * sx >= 0 ? 1 : -1; // which side of the axis (lateral unit is (sz, -sx))
  out.x = dock.x + sx * MOOR_ALONG + sz * MOOR_LAT * side;
  out.z = dock.z + sz * MOOR_ALONG - sx * MOOR_LAT * side;
  const s = seaward(dock);
  out.yaw = Math.abs(wrap(byaw - s)) <= Math.PI / 2 ? s : s + Math.PI;
  return out;
}

export interface MoorBoat {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  yawRate: number;
  throttle: number;
}
const _spot: MoorSpot = { x: 0, z: 0, yaw: 0 };

/** One fixed step. `dock` is the nearby city's dock (null when none), `throttle` the player's W/S input and `steer` the A/D input (-1..1); either one releases the berth. Returns true while parked. */
export function stepMoor(m: Moor, boat: MoorBoat, dock: Dock | null, throttle: number, dt: number, steer = 0): boolean {
  if (!dock) {
    m.held = m.latched = false;
    return false;
  }
  const spot = moorSpot(dock, boat.x, boat.z, boat.yaw, _spot);
  const dist = Math.hypot(boat.x - spot.x, boat.z - spot.z);
  if (m.held && (throttle !== 0 || steer !== 0)) {
    m.held = false;
    m.latched = true;
  }
  if (m.latched && (Math.abs(boat.speed) > RELEASE_SPEED || dist > MOOR_RANGE * 1.3)) m.latched = false;
  if (!m.held) {
    if (m.latched || Math.abs(boat.speed) >= MOOR_SPEED || dist > MOOR_RANGE || throttle !== 0 || steer !== 0)
      return false;
    if (Math.abs(wrap(boat.yaw - spot.yaw)) > MOOR_ALIGN) return false;
    m.held = true;
    boat.throttle = 0; // parked: releasing leaves the boat at rest until the player asks for speed
  }
  const k = 1 - Math.exp(-EASE * dt);
  boat.x += (spot.x - boat.x) * k;
  boat.z += (spot.z - boat.z) * k;
  boat.yaw += wrap(spot.yaw - boat.yaw) * k;
  boat.speed = boat.yawRate = 0;
  return true;
}
