// Own throws (timestamps), kept globally so the daily cap shows before the server says no. Sanitized, never throws.
import { readGlobal, writeGlobal } from '../store.ts';
import { BOTTLE_DAILY_MAX } from '../shared/bottles.ts';

export const THROWS_KEY = 'sails:bottle-throws';
const DAY = 86_400_000;

export function sanitizeThrows(raw: unknown): number[] {
  return Array.isArray(raw)
    ? (raw as unknown[]).filter((t): t is number => typeof t === 'number' && Number.isFinite(t) && t >= 0).slice(-20)
    : [];
}
export const loadThrows = (storage?: Storage | null): number[] => readGlobal(THROWS_KEY, sanitizeThrows, storage);

/** Throws left in the rolling 24 h before `now` (the server counts the same way). */
export const throwsLeft = (thrown: readonly number[], now: number): number =>
  Math.max(0, BOTTLE_DAILY_MAX - thrown.filter((t) => t > now - DAY).length);

export function addThrow(now: number, storage?: Storage | null): void {
  writeGlobal(THROWS_KEY, sanitizeThrows([...loadThrows(storage), now]), storage);
}
