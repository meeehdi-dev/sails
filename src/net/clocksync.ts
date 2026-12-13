// NTP-like clock sync: offset = server time - local midpoint of the request. Pure, no network.
import { readGlobal, writeGlobal } from '../store.ts';

export interface TimeSample {
  /** Local ms just before the request, and just after the response. */
  t0: number;
  t1: number;
  /** The server's `now` from the response. */
  server: number;
}

const MAX_RTT_MS = 3000;
/** A server clock before this, or further than a year from ours, is garbage (or a broken server), not a time to adopt. */
const MIN_SERVER_MS = Date.UTC(2025, 0, 1);
const MAX_SKEW_MS = 365 * 24 * 3600 * 1000;
/** Corrections beyond this snap instead of slewing (at 5% they would take minutes of a visibly wrong sky). */
const SNAP_MS = 60_000;
/** Samples further than this from the median offset are outliers (a slow path skews the midpoint by up to rtt / 2). */
const MIN_TOLERANCE_MS = 100;
/** The world clock may run this much faster or slower (seconds gained per second) while catching up. */
const SLEW_RATE = 0.05;

const median = (a: number[]): number => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Median offset of the sane samples after rejecting outliers; null when no sample is usable. */
export function estimateOffset(samples: readonly TimeSample[]): number | null {
  const ok = samples.filter(
    (s) =>
      s.t1 >= s.t0 &&
      s.t1 - s.t0 <= MAX_RTT_MS &&
      Number.isFinite(s.server) &&
      Number.isFinite(s.t0) &&
      s.server >= MIN_SERVER_MS &&
      Math.abs(s.server - s.t0) <= MAX_SKEW_MS,
  );
  if (ok.length === 0) return null;
  const offs = ok.map((s) => s.server - (s.t0 + s.t1) / 2);
  const med = median(offs);
  const tol = Math.max(MIN_TOLERANCE_MS, median(ok.map((s) => s.t1 - s.t0)));
  return median(offs.filter((o) => Math.abs(o - med) <= tol));
}

/**
 * The offset the game adds to `Date.now()`. A first estimate, or one more than a minute off, snaps;
 * smaller corrections are slewed at 5%, so the world clock never visibly jumps.
 */
export interface ClockFeed {
  setTarget(offsetMs: number): void;
  /** Advance the slew by `dtSec` and return the offset to use this frame. */
  step(dtSec: number): number;
  readonly target: number;
}

export function createClockFeed(initialMs: number | null): ClockFeed {
  let cur = initialMs ?? 0,
    target = cur,
    synced = initialMs !== null;
  return {
    setTarget(ms) {
      if (!Number.isFinite(ms)) return;
      target = ms;
      if (!synced || Math.abs(ms - cur) > SNAP_MS) cur = ms;
      synced = true;
    },
    step(dt) {
      const max = SLEW_RATE * Math.max(0, dt) * 1000;
      cur += Math.max(-max, Math.min(max, target - cur));
      return cur;
    },
    get target() {
      return target;
    },
  };
}

export const OFFSET_KEY = 'sails:clockoffset';
const sanitizeOffset = (raw: unknown): number | null => {
  const v = typeof raw === 'object' && raw !== null ? (raw as { ms?: unknown }).ms : null;
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e12 ? v : null;
};
/** The last good offset, so an offline start still has the right shared time (null when never synced). */
export const loadOffset = (storage?: Storage | null): number | null => readGlobal(OFFSET_KEY, sanitizeOffset, storage);
export const saveOffset = (ms: number, storage?: Storage | null): boolean => writeGlobal(OFFSET_KEY, { ms }, storage);
