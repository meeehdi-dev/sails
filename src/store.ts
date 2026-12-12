// localStorage helpers: a global key, and a per-seed key holding `{[seed]: value}` with a least-recently-used seed limit.
// Input is sanitized by the caller's function, size is capped, nothing throws.
const MAX_SEEDS = 200,
  MAX_CHARS = 500_000;

type Sanitize<T> = (raw: unknown) => T;

// Blocked storage (privacy mode, sandboxed iframe) throws on access: treat it as absent.
function defaultStorage(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

function readJson(key: string, storage: Storage | null): unknown {
  try {
    const text = storage?.getItem(key);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function writeText(key: string, text: string, storage: Storage | null): boolean {
  try {
    if (!storage) return false;
    storage.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

function stringify(value: unknown): string | null {
  try {
    const text = JSON.stringify(value);
    return text.length > MAX_CHARS ? null : text;
  } catch {
    return null;
  }
}

export function readGlobal<T>(key: string, sanitize: Sanitize<T>, storage: Storage | null = defaultStorage()): T {
  return sanitize(readJson(key, storage));
}

export function writeGlobal<T>(key: string, value: T, storage: Storage | null = defaultStorage()): boolean {
  const text = stringify(value);
  return text !== null && writeText(key, text, storage);
}

// Integer-like keys ignore insertion order in JS objects, so recency lives in an explicit list under ORDER_KEY.
const ORDER_KEY = '~lru';

function seedMap(key: string, storage: Storage | null): Record<string, unknown> {
  const raw = readJson(key, storage);
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) out[k] = v;
  return out;
}

export function readSeeded<T>(
  key: string,
  seed: number,
  sanitize: Sanitize<T>,
  storage: Storage | null = defaultStorage(),
): T {
  return sanitize(seedMap(key, storage)[String(seed)]);
}

/** Writes this seed's value and marks it most recently used. Drops the oldest seeds past the limit, and while over the size cap. */
export function writeSeeded<T>(
  key: string,
  seed: number,
  value: T,
  storage: Storage | null = defaultStorage(),
): boolean {
  const all = seedMap(key, storage);
  const k = String(seed);
  const prev = Array.isArray(all[ORDER_KEY]) ? (all[ORDER_KEY] as unknown[]) : [];
  const seeds = Object.keys(all).filter((s) => s !== ORDER_KEY);
  // known order first (oldest to newest, deduped), then seeds without a recorded position (legacy data)
  const known = new Set(prev.filter((s): s is string => typeof s === 'string' && s !== ORDER_KEY && s in all));
  const order = [...seeds.filter((s) => !known.has(s)), ...known];
  const next = [...order.filter((s) => s !== k), k];
  all[k] = value;
  for (const old of next.splice(0, Math.max(0, next.length - MAX_SEEDS))) delete all[old];
  for (;;) {
    all[ORDER_KEY] = next;
    const text = stringify(all);
    if (text !== null) return writeText(key, text, storage);
    if (next.length <= 1) return false; // the seed being written alone is too big
    delete all[next.shift() as string];
  }
}
