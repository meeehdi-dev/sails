// PURE: detects the hull landing after falling off a wave (drives the bow splash visuals + sound).

/** Bow vertical speed (m/s) a fall must reach to splash; at DROP_FULL the splash is full size. */
export const DROP_MIN = 0.55,
  DROP_FULL = 1.9,
  DROP_GAP = 0.7; // s between splashes

export interface DropDetector {
  /** `v` = bow vertical velocity (m/s, + up). Returns a splash level 0..1 on landing, else 0. */
  step(dt: number, v: number): number;
}

/** Calibrated on the boat physics: falls > 0.6 m/s happen ~10/min idle, ~25/min at full speed; max ~2.5. */
export function createDropDetector(): DropDetector {
  let min = 0,
    gap = 0,
    last = 0; // fall speed of the last splash
  return {
    step(dt, v) {
      gap -= dt;
      if (v < min) {
        min = v;
        return 0;
      }
      // landed: the fall has lost half its speed
      if (min >= 0 || v <= min * 0.5) return 0;
      const fall = -min;
      min = 0;
      if (fall < DROP_MIN || (gap > 0 && fall <= last * 1.5)) return 0; // a much harder landing beats the cooldown
      gap = DROP_GAP;
      last = fall;
      return Math.min(1, 0.15 + (0.85 * (fall - DROP_MIN)) / (DROP_FULL - DROP_MIN));
    },
  };
}
