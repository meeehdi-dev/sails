// Rig state of one remote boat: the boom trim is computed locally from its yaw and the shared wind, hoist comes from its fix.
import { trimTarget } from '../boat/physics.ts';
import { smooth } from '../world/rng.ts';

export interface RemoteRig {
  trim: number;
  hoist: number;
  /** False until the first step, which snaps instead of easing. */
  init: boolean;
}
export const createRemoteRig = (): RemoteRig => ({ trim: 0, hoist: 0, init: false });

/** Rate (1/s) the shown trim and hoist chase their targets. */
const EASE = 1.5;

/** Eases `r` toward the targets for a boat at `yaw` doing `speed`; `fixHoist` undefined (old client/server) falls back to speed. */
export function stepRemoteRig(
  r: RemoteRig,
  dt: number,
  yaw: number,
  speed: number,
  windX: number,
  windZ: number,
  windStrength: number,
  fixHoist: number | undefined,
): void {
  const sy = Math.sin(yaw),
    cy = Math.cos(yaw);
  const trim = trimTarget(windX * cy - windZ * sy, windX * sy + windZ * cy, r.trim) * smooth(0, 0.3, windStrength);
  const hoist = fixHoist ?? smooth(0.5, 2, speed);
  const k = r.init ? 1 - Math.exp(-dt * EASE) : 1;
  r.init = true;
  r.trim += (trim - r.trim) * k;
  r.hoist += (hoist - r.hoist) * k;
}
