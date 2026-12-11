export interface Params {
  debug: boolean;
  /** Fixed start hour; null = start at 17.5 and auto-cycle. */
  hour: number | null;
  x: number;
  z: number;
  yaw: number;
  /** Camera orbit pitch, null = default. */
  pitch: number | null;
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
    hour: num('hour'),
    x: num('x') ?? 0,
    z: num('z') ?? 0,
    yaw: num('yaw') ?? 0,
    pitch: num('pitch'),
  };
}
