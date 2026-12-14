// Player profile (global store). `playerId` and `token` stay null until the first online registration (S22). Never throws.
import { readGlobal, writeGlobal } from './store.ts';
import { validateName } from './shared/names.ts';

export const PROFILE_KEY = 'sails:profile';

export interface Profile {
  /** null until the player has picked one (the first-launch dialog shows then). */
  name: string | null;
  playerId: string | null;
  token: string | null;
}

const MAX_FIELD = 200;
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= MAX_FIELD ? v : null);

export function sanitizeProfile(raw: unknown): Profile {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const n = validateName(o.name);
  return { name: n.ok ? n.name : null, playerId: str(o.playerId), token: str(o.token) };
}

export function loadProfile(storage?: Storage | null): Profile {
  return readGlobal(PROFILE_KEY, sanitizeProfile, storage);
}

export function saveProfile(profile: Profile, storage?: Storage | null): boolean {
  return writeGlobal(PROFILE_KEY, sanitizeProfile(profile), storage);
}

const CODE_PREFIX = 'S1-';

/** A copyable identity code (holds the secret token, so it is a password). Null until registered. */
export function encodeProfileCode(p: Profile): string | null {
  if (!p.token || !p.playerId) return null;
  const bytes = new TextEncoder().encode(JSON.stringify({ id: p.playerId, token: p.token, name: p.name }));
  return (
    CODE_PREFIX +
    btoa(String.fromCharCode(...bytes))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceAll('=', '')
  );
}

/** The profile a code carries, or null when it is not a valid code. */
export function decodeProfileCode(s: string): Profile | null {
  const t = s.trim();
  if (!t.startsWith(CODE_PREFIX)) return null;
  try {
    const bin = atob(t.slice(CODE_PREFIX.length).replaceAll('-', '+').replaceAll('_', '/'));
    const o = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))),
    );
    const p = sanitizeProfile({ name: o?.name, playerId: o?.id, token: o?.token });
    return p.token && p.playerId ? p : null;
  } catch {
    return null;
  }
}
