// PURE docking: the player asks to dock (`berthSide` says when it is on offer, `moorAt` does it) and the boat eases into a parked spot
// alongside the dock (position + yaw) and stays there until any throttle/steer input. Runs once per fixed physics step after `stepBoat`.
import { DOCK_BUMP_R, DOCK_LEN, type Dock } from '../world/decor.ts';
import { HULL_HALF, OTHER_R, type Hull } from './bump.ts';
import { HULL_R, type Circle } from './physics.ts';

/** Docking is offered below MOOR_SPEED (m/s, 3 kn) and within MOOR_RANGE (m) of the boat's own-side spot. */
export const MOOR_RANGE = 9,
  MOOR_SPEED = 3 / 1.94;
/** A remote hull centre closer than this (m) to the spot means the berth is taken. */
const BERTH_CLEAR = HULL_R + OTHER_R + HULL_HALF;
/** The spot sits this far (m) along the dock from its centre (toward the tip; slid further out if the island's ground circle is in the way) and out from its axis: the boat's side touches the planks (hull circle resting on the dock's bump circles). */
export const MOOR_ALONG = 3.5,
  MOOR_LAT = DOCK_BUMP_R + HULL_R + 0.02;
const EASE = 1.6, // 1/s: how fast the boat glides in
  OFFER_MARGIN = 0.5; // m: the offer wants the berth a bit clearer than a release needs, so a boat hovering at the edge doesn't flicker the prompt

export interface MoorSpot {
  x: number;
  z: number;
  yaw: number;
}
export interface Moor {
  /** Gliding into / resting at the spot. */
  held: boolean;
  /** Which side of the dock the berth is on (+1/-1), fixed when docking starts so the spot never jumps across the dock. */
  side: number;
}
export const createMoor = (): Moor => ({ held: false, side: 0 });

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
  slip: number;
  yawRate: number;
  throttle: number;
}
const _spot: MoorSpot = { x: 0, z: 0, yaw: 0 };

const taken = (spot: MoorSpot, hulls: readonly Hull[], n: number, margin = 0): boolean => {
  for (let i = 0; i < n; i++)
    if (Math.hypot(hulls[i]!.x - spot.x, hulls[i]!.z - spot.z) < BERTH_CLEAR + margin) return true;
  return false;
};

/** The side (+1/-1) the boat can dock on right now, or 0: no dock, already held, too fast, too far from its own-side spot, or a remote boat is in the berth. */
export function berthSide(
  m: Moor,
  boat: MoorBoat,
  dock: Dock | null,
  island: Circle | null,
  hulls: readonly Hull[],
  n: number,
): number {
  if (!dock || m.held || Math.abs(boat.speed) >= MOOR_SPEED) return 0;
  const side = dockSide(dock, boat.x, boat.z),
    spot = moorSpot(dock, side, boat.yaw, _spot, island);
  if (Math.hypot(boat.x - spot.x, boat.z - spot.z) > MOOR_RANGE || taken(spot, hulls, n, OFFER_MARGIN)) return 0;
  return side;
}

/** Start docking on `side` (from `berthSide`): the boat parks with its throttle at rest. */
export function moorAt(m: Moor, boat: MoorBoat, side: number): void {
  m.held = true;
  m.side = side;
  boat.throttle = 0;
}

/** One fixed step. `dock` is the nearby city's dock (null when none), `throttle` the player's W/S input and `steer` the A/D input (-1..1); either one releases the berth, as does a remote boat arriving in it. Returns true while parked. */
export function stepMoor(
  m: Moor,
  boat: MoorBoat,
  dock: Dock | null,
  throttle: number,
  dt: number,
  steer: number,
  island: Circle | null,
  hulls: readonly Hull[],
  n: number,
): boolean {
  if (!m.held) return false;
  if (!dock || throttle !== 0 || steer !== 0) return (m.held = false);
  const spot = moorSpot(dock, m.side, boat.yaw, _spot, island);
  if (taken(spot, hulls, n)) return (m.held = false);
  const k = 1 - Math.exp(-EASE * dt),
    dx = spot.x - boat.x,
    dz = spot.z - boat.z,
    // capped at docking speed: no jerk from metres out, and bumpBoats (stronger) keeps it out of boats in the way
    c = Math.min(k, (MOOR_SPEED * dt) / Math.max(1e-6, Math.hypot(dx, dz)));
  boat.x += dx * c;
  boat.z += dz * c;
  boat.yaw += wrap(spot.yaw - boat.yaw) * k;
  boat.speed = boat.slip = boat.yawRate = 0;
  return true;
}
