// localStorage helpers: a global key, sanitized on read.
// Input is sanitized by the caller's function, size is capped, nothing throws.
const MAX_CHARS = 500_000;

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

/** Keys of retired browser-side discovery, chart and stamp stores (the server is the only record now); removed once on load. */
const LEGACY_PREFIXES = ['sails:discovered', 'sails:charts', 'sails:shared', 'sails:stamps'];
export function removeLegacyKeys(storage: Storage | null = defaultStorage()): void {
  try {
    if (!storage) return;
    const old: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && LEGACY_PREFIXES.some((p) => k.startsWith(p))) old.push(k);
    }
    for (const k of old) storage.removeItem(k);
  } catch {
    // blocked storage: nothing to clean
  }
}
