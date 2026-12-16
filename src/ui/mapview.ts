/** Nautical units in metres. */
export const CABLE = 185.2,
  MILE = 1852;

/** Pure north-up map transform: screen x = world x, screen y = world z (forward at yaw 0 is -z, up). */
export interface MapView {
  cx: number;
  cy: number;
  wx: number;
  wz: number;
  /** px per metre */
  scale: number;
}

export interface Pt {
  x: number;
  y: number;
}

export function toScreen(v: MapView, wx: number, wz: number, out: Pt): Pt {
  out.x = v.cx + (wx - v.wx) * v.scale;
  out.y = v.cy + (wz - v.wz) * v.scale;
  return out;
}

export function toWorld(v: MapView, sx: number, sy: number, out: Pt): Pt {
  out.x = v.wx + (sx - v.cx) / v.scale;
  out.y = v.wz + (sy - v.cy) / v.scale;
  return out;
}

/** Canvas rotation (clockwise, rad) for a marker drawn pointing up; boat forward is (-sin yaw, -cos yaw). */
export function headingAngle(yaw: number): number {
  return -yaw;
}

export function lerpView(a: MapView, b: MapView, t: number, out: MapView): MapView {
  out.cx = a.cx + (b.cx - a.cx) * t;
  out.cy = a.cy + (b.cy - a.cy) * t;
  out.wx = a.wx + (b.wx - a.wx) * t;
  out.wz = a.wz + (b.wz - a.wz) * t;
  out.scale = a.scale + (b.scale - a.scale) * t;
  return out;
}

/** Scale by factor (clamped to [min,max]) keeping the world point under (sx,sy) fixed. */
export function zoomAt(v: MapView, sx: number, sy: number, factor: number, min: number, max: number): void {
  const ns = Math.min(max, Math.max(min, v.scale * factor));
  v.wx += (sx - v.cx) * (1 / v.scale - 1 / ns);
  v.wz += (sy - v.cy) * (1 / v.scale - 1 / ns);
  v.scale = ns;
}

const ORIGIN_LAT = 40 * 600, // tenths of a minute: origin is 40°00.0′ N, 20°00.0′ W
  ORIGIN_LON = 20 * 600,
  M_PER_TENTH = 185.2; // 1′ = 1852 m on both axes (no cos(lat))

function dm(tenths: number, pos: string, neg: string): string {
  const a = Math.abs(tenths),
    t = a % 600;
  return `${Math.floor(a / 600)}°${String(Math.floor(t / 10)).padStart(2, '0')}.${t % 10}′ ${tenths >= 0 ? pos : neg}`;
}

/** World metres to a degrees-and-decimal-minutes position, e.g. `40°12.4′ N  19°48.9′ W`; north is -z, east +x. */
export function latLong(x: number, z: number): string {
  // shortcut: no clamp beyond ±90° lat (~4,800 km out), upgrade if anyone sails that far
  const lat = ORIGIN_LAT + Math.round(-z / M_PER_TENTH);
  const lon = -ORIGIN_LON + Math.round(x / M_PER_TENTH);
  return `${dm(lat, 'N', 'S')}  ${dm(lon, 'E', 'W')}`;
}

export interface ScaleStep {
  m: number;
  label: string;
  ticks: number;
}

const STEPS: readonly ScaleStep[] = [
  { m: CABLE, label: '1 cable', ticks: 1 },
  { m: 2 * CABLE, label: '2 cables', ticks: 2 },
  { m: 5 * CABLE, label: '5 cables', ticks: 5 },
  { m: MILE, label: '1 mile', ticks: 10 },
  { m: 2 * MILE, label: '2 miles', ticks: 2 },
  { m: 5 * MILE, label: '5 miles', ticks: 5 },
  { m: 10 * MILE, label: '10 miles', ticks: 10 },
  { m: 20 * MILE, label: '20 miles', ticks: 4 },
  { m: 50 * MILE, label: '50 miles', ticks: 5 },
];

/** Largest nautical scale-bar length that fits in maxPx (smallest if none fits). Returns a shared entry: do not mutate. */
export function scaleStep(pxPerM: number, maxPx: number): ScaleStep {
  let best = STEPS[0]!;
  for (let i = 1; i < STEPS.length; i++) {
    if (STEPS[i]!.m * pxPerM <= maxPx) best = STEPS[i]!;
  }
  return best;
}
