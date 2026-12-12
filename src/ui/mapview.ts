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
