// Display-name validation, shared with the server: pure, no DOM, erasable TypeScript only.
import blocklist from './blocklist.json' with { type: 'json' };

export const NAME_MIN = 2,
  NAME_MAX = 20;

/** Raw input longer than this is rejected before NFKC (which can expand a character a lot). */
const RAW_MAX = NAME_MAX * 4;

export type NameResult = { ok: true; name: string } | { ok: false; reason: string };

const ALLOWED = /^[\p{L}\p{Nd} \-'_.]+$/u;
const FILLERS = /[\u115F\u1160\u3164\uFFA0]/u; // invisible Hangul "letters": a blank-looking name
const VISIBLE = /[\p{L}\p{Nd}]/u;
const LEET: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '!': 'i',
  '3': 'e',
  '4': 'a',
  '@': 'a',
  '5': 's',
  $: 's',
  '7': 't',
};

/** ASCII value of a decimal digit from any script (digit runs are contiguous and aligned to 10). */
function digitValue(c: string): number {
  const cp = c.codePointAt(0)!;
  let start = cp;
  while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--;
  return (cp - start) % 10;
}

/** Lowercase, other-script digits to ASCII, leetspeak undone, separators dropped; optionally letters collapsed ("fuuuck"). */
function squash(name: string, collapse: boolean): string {
  let out = '';
  for (const ch of name.toLowerCase()) {
    const d = /\p{Nd}/u.test(ch) ? String(digitValue(ch)) : ch;
    const c = LEET[d] ?? d;
    if (/[\p{L}\p{Nd}]/u.test(c) && !(collapse && c === out.at(-1))) out += c;
  }
  return out;
}

// Innocent names that contain a blocked word. Removed from the squashed name before matching.
const ALLOWED_WORDS = ['nazir', 'shitake', 'shiitake', 'therapist', 'scunthorpe'];
const hits = (s: string, blocked: string[], allowed: string[]): boolean => {
  const t = allowed.reduce((acc, w) => acc.replaceAll(w, ' '), s);
  return blocked.some((w) => t.includes(w));
};
const PLAIN = { blocked: (blocklist as string[]).map((w) => squash(w, false)), allowed: ALLOWED_WORDS };
const COLLAPSED = {
  blocked: (blocklist as string[]).map((w) => squash(w, true)),
  allowed: ALLOWED_WORDS.map((w) => squash(w, true)),
};

/** The collapsed check only runs when the name has repeats; otherwise "Niger" would match the collapsed "nigger". */
function isBlocked(name: string): boolean {
  const plain = squash(name, false);
  const collapsed = squash(name, true);
  return (
    hits(plain, PLAIN.blocked, PLAIN.allowed) ||
    (collapsed !== plain && hits(collapsed, COLLAPSED.blocked, COLLAPSED.allowed))
  );
}

/** Normalizes (NFKC, trimmed, inner whitespace collapsed) and validates a display name. Never throws. */
export function validateName(raw: unknown): NameResult {
  if (typeof raw !== 'string') return { ok: false, reason: 'Pick a name.' };
  if (raw.length > RAW_MAX) return { ok: false, reason: `Use ${NAME_MIN} to ${NAME_MAX} characters.` };
  const name = raw.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  const len = Array.from(name).length; // code points
  if (len < NAME_MIN || len > NAME_MAX) return { ok: false, reason: `Use ${NAME_MIN} to ${NAME_MAX} characters.` };
  if (!ALLOWED.test(name) || FILLERS.test(name))
    return { ok: false, reason: "Letters, numbers, spaces and - ' _ . only." };
  if (!VISIBLE.test(name)) return { ok: false, reason: 'Include at least one letter or number.' };
  if (/\p{Script=Latin}/u.test(name) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(name))
    return { ok: false, reason: 'Please stick to one alphabet.' };
  if (/(.)\1\1/u.test(name)) return { ok: false, reason: 'No more than two of the same character in a row.' };
  if (isBlocked(name)) return { ok: false, reason: 'Please pick another name.' };
  return { ok: true, name };
}
