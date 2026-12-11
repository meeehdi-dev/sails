import { QUALITIES, type Quality } from './settings.ts';
import { parseSeed } from './world/rng.ts';

/** Every field is null when the URL doesn't give it. */
export interface Params {
  debug: boolean;
  /** Skip the title screen and start sailing (dev / screenshots). */
  autostart: boolean;
  hour: number | null;
  x: number | null;
  z: number | null;
  yaw: number | null;
  seed: number | null;
  /** Camera orbit pitch. */
  pitch: number | null;
  /** Dev override of the saved quality setting. */
  quality: Quality | null;
}

export function parseParams(search: string): Params {
  const q = new URLSearchParams(search);
  const num = (k: string): number | null => {
    const v = q.get(k);
    if (v === null || v.trim() === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    debug: q.has('debug'),
    autostart: q.has('autostart'),
    hour: num('hour'),
    x: num('x'),
    z: num('z'),
    yaw: num('yaw'),
    pitch: num('pitch'),
    seed: q.get('seed')?.trim() ? parseSeed(q.get('seed')!) : null,
    quality: QUALITIES.find((v) => v === q.get('quality')) ?? null,
  };
}
