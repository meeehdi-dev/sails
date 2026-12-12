// Save/load hooks. main.ts wires these to the live game via `bindSession`.
import type { WorldSnapshot } from './state.ts';

export interface Session {
  getSnapshot(): WorldSnapshot;
  /** Teleport boat + clock + seed: rebuilds islands and resets the floating origin. */
  applySnapshot(s: WorldSnapshot): void;
}

let bound: Session | null = null;
export const bindSession = (s: Session): void => {
  bound = s;
};
export function getSnapshot(): WorldSnapshot {
  if (!bound) throw new Error('session not ready');
  return bound.getSnapshot();
}
export function applySnapshot(s: WorldSnapshot): void {
  if (!bound) throw new Error('session not ready');
  bound.applySnapshot(s);
}
