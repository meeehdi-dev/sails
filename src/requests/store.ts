// Dock requests, kept globally: the accepted ones plus two counters (deliveries, dock arrivals) that seed the next offers.
// Sanitized, capped, never throws. Offers are not saved: they exist only while the invitation letter is open.
import { readGlobal, writeGlobal } from '../store.ts';
import { sanitizeActive, type Request } from './requests.ts';

export const REQUESTS_KEY = 'sails:requests';

export interface RequestState {
  active: Request[];
  completed: number;
  arrivals: number;
}

const MAX_COUNT = 1_000_000;
const count = (v: unknown): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_COUNT ? v : 0;

export function sanitizeState(raw: unknown): RequestState {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return { active: sanitizeActive(o.active), completed: count(o.completed), arrivals: count(o.arrivals) };
}

export const loadRequests = (storage?: Storage | null): RequestState =>
  readGlobal(REQUESTS_KEY, sanitizeState, storage);
export const saveRequests = (s: RequestState, storage?: Storage | null): boolean =>
  writeGlobal(REQUESTS_KEY, sanitizeState(s), storage);
