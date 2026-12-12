// Discovered cities per world seed, under their own localStorage key (SaveData stays untouched). Never throws.
export const DISCOVERED_KEY = 'sails:discovered';

export type DiscoveredMap = Record<string, string[]>;

const MAX_SEEDS = 200,
  MAX_IDS = 2000,
  MAX_ID_LEN = 64;

export function sanitizeDiscovered(raw: unknown): DiscoveredMap {
  const out: DiscoveredMap = Object.create(null) as DiscoveredMap;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [seed, ids] of Object.entries(raw).slice(-MAX_SEEDS)) {
    if (!Array.isArray(ids)) continue;
    const list = new Set<string>();
    for (const id of ids) {
      if (typeof id === 'string' && id.length > 0 && id.length <= MAX_ID_LEN) list.add(id);
      if (list.size >= MAX_IDS) break;
    }
    out[seed] = [...list];
  }
  return out;
}

function readAll(storage: Storage): DiscoveredMap {
  try {
    const text = storage.getItem(DISCOVERED_KEY);
    return sanitizeDiscovered(text ? JSON.parse(text) : null);
  } catch {
    return sanitizeDiscovered(null);
  }
}

/** City ids discovered on this seed (a map screen can list them). */
export function loadDiscovered(seed: number, storage: Storage = localStorage): string[] {
  return readAll(storage)[String(seed)] ?? [];
}

/** Records and writes immediately; returns false if the write failed. */
export function markDiscovered(seed: number, id: string, storage: Storage = localStorage): boolean {
  try {
    const all = readAll(storage);
    const key = String(seed);
    const ids = all[key] ?? [];
    if (!ids.includes(id) && ids.length < MAX_IDS) ids.push(id);
    delete all[key]; // re-insert last: the seed cap drops the least recently used
    all[key] = ids;
    storage.setItem(DISCOVERED_KEY, JSON.stringify(sanitizeDiscovered(all)));
    return true;
  } catch {
    return false;
  }
}
