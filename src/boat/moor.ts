// PURE dock magnetism: a boat that is nearly stopped near a city dock, roughly parallel to it, eases into a parked spot alongside
// (position + yaw) and stays there until any throttle input. Runs once per fixed physics step after `stepBoat`, so it is deterministic.
import { DOCK_BUMP_R, DOCK_LEN, type Dock } from '../world/decor.ts';
import { HULL_R, type Circle } from './physics.ts';

/** The pull starts within this distance (m) of the spot, below MOOR_SPEED (m/s), and within MOOR_ALIGN (rad) of the dock's axis. */
export const MOOR_RANGE = 12,
  MOOR_SPEED = 2,
  MOOR_ALIGN = 0.9;
/** The spot sits this far (m) along the dock from its centre (toward the tip; slid further out if the island's ground circle is in the way) and out from its axis: the boat's side touches the planks (hull circle resting on the dock's bump circles). */
export const MOOR_ALONG = 3.5,
  MOOR_LAT = DOCK_BUMP_R + HULL_R + 0.02;
const EASE = 1.6, // 1/s: how fast the boat glides in
  RELEASE_SPEED = 2.2; // faster than this, or farther than 1.3 x range, re-arms a released boat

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
  /** Which side of the dock the berth is on (+1/-1), fixed when the pull starts so the spot never jumps across the dock. */
  side: number;
}
export const createMoor = (): Moor => ({ held: false, latched: false, side: 0 });

/** The boat's yaw when it heads along the dock's axis toward the sea (forward is -sin, -cos). */
const seaward = (dock: Dock): number => dock.yaw + Math.PI;
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Side of the dock's axis (+1/-1) a point is on (lateral unit is (cos, -sin) of the dock yaw). */
export const dockSide = (dock: Dock, x: number, z: number): number =>
  (x - dock.x) * Math.cos(dock.yaw) - (z - dock.z) * Math.sin(dock.yaw) >= 0 ? 1 : -1;

/** The parking spot on `side` of the dock, facing whichever way along the dock is nearer `byaw`. `island` (ground circle) pushes the spot out along the axis until the hull clears it. Writes `out`. */
export function moorSpot(
  dock: Dock,
  side: number,
  byaw: number,
  out: MoorSpot,
  island: Circle | null = null,
): MoorSpot {
  const sx = Math.sin(dock.yaw),
    sz = Math.cos(dock.yaw);
  let along = MOOR_ALONG;
  const at = (): void => {
    out.x = dock.x + sx * along + sz * MOOR_LAT * side;
    out.z = dock.z + sz * along - sx * MOOR_LAT * side;
  };
  at();
  if (island) {
    const min = island.r + HULL_R + 0.05;
    while (along < DOCK_LEN / 2 + 2 && Math.hypot(out.x - island.x, out.z - island.z) < min) {
      along += 0.25;
      at();
    }
  }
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
export function stepMoor(
  m: Moor,
  boat: MoorBoat,
  dock: Dock | null,
  throttle: number,
  dt: number,
  steer = 0,
  island: Circle | null = null,
): boolean {
  if (!dock) {
    m.held = m.latched = false;
    return false;
  }
  const side = m.held ? m.side : dockSide(dock, boat.x, boat.z),
    spot = moorSpot(dock, side, boat.yaw, _spot, island);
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
    m.side = side;
    boat.throttle = 0; // parked: releasing leaves the boat at rest until the player asks for speed
  }
  const k = 1 - Math.exp(-EASE * dt);
  boat.x += (spot.x - boat.x) * k;
  boat.z += (spot.z - boat.z) * k;
  boat.yaw += wrap(spot.yaw - boat.yaw) * k;
  boat.speed = boat.yawRate = 0;
  return true;
}
