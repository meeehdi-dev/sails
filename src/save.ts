// localStorage persistence: one JSON blob under `sails:v1`. Never throws.
import { sanitizeSettings, type Settings } from './settings.ts';
import { WORLD_SEED, type WorldSnapshot } from './world/state.ts';

export const SAVE_KEY = 'sails:v1';

export interface SaveData {
  version: 1;
  settings: Settings;
  world: WorldSnapshot | null;
  savedAt: number;
}

export function defaultSave(): SaveData {
  return { version: 1, settings: sanitizeSettings(null), world: null, savedAt: 0 };
}

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function sanitizeWorld(raw: unknown): WorldSnapshot | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const w = raw as Record<string, unknown>;
  const { seed, x, z, yaw } = w;
  // Saves from other seeds (the old per-player seas) reset to a fresh start on the shared sea. The saved hour is ignored: the clock is global.
  if (seed !== WORLD_SEED) return null;
  if (!fin(x) || !fin(z) || !fin(yaw)) return null;
  return { seed, x, z, yaw };
}

export function loadSave(storage: Storage = localStorage): SaveData {
  try {
    const text = storage.getItem(SAVE_KEY);
    if (!text) return defaultSave();
    const raw: unknown = JSON.parse(text);
    if (typeof raw !== 'object' || raw === null) return defaultSave();
    const o = raw as Record<string, unknown>;
    if (o.version !== 1) return defaultSave();
    return {
      version: 1,
      settings: sanitizeSettings(o.settings),
      world: sanitizeWorld(o.world),
      savedAt: fin(o.savedAt) ? o.savedAt : 0,
    };
  } catch {
    return defaultSave();
  }
}

/** Returns false if the write failed (quota, private mode, security). */
export function writeSave(data: SaveData, storage: Storage = localStorage): boolean {
  try {
    storage.setItem(SAVE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export interface Autosave {
  start(): void;
  stop(): void;
  flush(): void;
}

/** Saves every `intervalMs`, on pagehide and when the tab hides. A null world keeps the previous saved world. */
export function createAutosave(
  getWorld: () => WorldSnapshot | null,
  getSettings: () => Settings,
  opts: { intervalMs?: number; storage?: Storage } = {},
): Autosave {
  const { intervalMs = 5000 } = opts;
  let timer: ReturnType<typeof setInterval> | null = null;
  const flush = (): void => {
    const storage = opts.storage ?? localStorage;
    const world = getWorld() ?? loadSave(storage).world;
    writeSave({ version: 1, settings: sanitizeSettings(getSettings()), world, savedAt: Date.now() }, storage);
  };
  const onHide = (): void => {
    if (document.visibilityState === 'hidden') flush();
  };
  return {
    start() {
      if (timer !== null) return;
      timer = setInterval(flush, intervalMs);
      addEventListener('pagehide', flush);
      document.addEventListener('visibilitychange', onHide);
    },
    stop() {
      if (timer === null) return;
      clearInterval(timer);
      timer = null;
      removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHide);
    },
    flush,
  };
}
