import { createHash, randomBytes } from 'node:crypto';
import { isToken } from '../src/shared/protocol.ts';

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** 32 random bytes, base64url (43 chars). Only its SHA-256 is stored. */
export const newToken = (): string => randomBytes(32).toString('base64url');

/** The well-formed token from `Authorization: Bearer <token>`, or null. */
export function bearer(header: string | undefined): string | null {
  const m = /^Bearer (\S+)$/.exec(header ?? '');
  return m && isToken(m[1]) ? m[1] : null;
}
