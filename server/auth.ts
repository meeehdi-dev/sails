import { createHash, randomBytes, randomInt } from 'node:crypto';
import { isToken } from '../src/shared/protocol.ts';

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** 32 random bytes, base64url (43 chars). Only its SHA-256 is stored. */
export const newToken = (): string => randomBytes(32).toString('base64url');

// No 0/1/I/O so a code can be read aloud or typed from paper.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const GROUPS = 4,
  GROUP_LEN = 5;

/** Recovery code like "K7QMD-2XHVA-PN4TC-8RWJB" (100 bits). */
export function newRecoveryCode(): string {
  const groups: string[] = [];
  for (let g = 0; g < GROUPS; g++) {
    let s = '';
    for (let i = 0; i < GROUP_LEN; i++) s += ALPHABET[randomInt(ALPHABET.length)];
    groups.push(s);
  }
  return groups.join('-');
}

/** Canonical form of a typed code (case, dashes and spaces ignored), or null when it cannot be one. */
export function normalizeRecoveryCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 64) return null;
  const s = raw.toUpperCase().replace(/[\s-]/g, '');
  if (s.length !== GROUPS * GROUP_LEN || Array.from(s).some((c) => !ALPHABET.includes(c))) return null;
  return s;
}

/** The well-formed token from `Authorization: Bearer <token>`, or null. */
export function bearer(header: string | undefined): string | null {
  const m = /^Bearer (\S+)$/.exec(header ?? '');
  return m && isToken(m[1]) ? m[1] : null;
}
