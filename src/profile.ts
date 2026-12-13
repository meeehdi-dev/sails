// Player profile (global store). `playerId`, `token` and `recovery` stay null until the first online registration (S22). Never throws.
import { readGlobal, writeGlobal } from './store.ts';
import { validateName } from './shared/names.ts';

export const PROFILE_KEY = 'sails:profile';

export interface Profile {
  /** null until the player has picked one (the first-launch dialog shows then). */
  name: string | null;
  playerId: string | null;
  token: string | null;
  /** Shown once at registration; lets the player restore this identity in another browser. Secret. */
  recovery: string | null;
}

const MAX_FIELD = 200;
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= MAX_FIELD ? v : null);

export function sanitizeProfile(raw: unknown): Profile {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const n = validateName(o.name);
  return { name: n.ok ? n.name : null, playerId: str(o.playerId), token: str(o.token), recovery: str(o.recovery) };
}

export function loadProfile(storage?: Storage | null): Profile {
  return readGlobal(PROFILE_KEY, sanitizeProfile, storage);
}

export function saveProfile(profile: Profile, storage?: Storage | null): boolean {
  return writeGlobal(PROFILE_KEY, sanitizeProfile(profile), storage);
}
