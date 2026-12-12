// PURE school steering for the cabin aquarium (no three): wander + weak cohesion/alignment + separation + soft walls, in a box.
// The same idea as the open-sea schools in wildlife/actors.ts, but in a small tank. Allocation-free: mutates the fish in place.
export interface SchoolFish {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Cruising speed, m/s. */
  spd: number;
  /** Personal phase. */
  ph: number;
  /** Body length (m): separation distance. */
  len: number;
}
export interface TankBox {
  hx: number;
  hy: number;
  hz: number;
}

export function stepSchool(f: readonly SchoolFish[], dt: number, t: number, b: TankBox): void {
  const n = f.length;
  if (n === 0) return;
  let cx = 0,
    cy = 0,
    cz = 0,
    mx = 0,
    my = 0,
    mz = 0;
  for (const a of f) {
    cx += a.x;
    cy += a.y;
    cz += a.z;
    mx += a.vx;
    my += a.vy;
    mz += a.vz;
  }
  cx /= n;
  cy /= n;
  cz /= n;
  for (let i = 0; i < n; i++) {
    const a = f[i]!;
    let ax = Math.sin(t * 0.7 + a.ph) * 0.05 + (cx - a.x) * 0.1 + (mx / n - a.vx) * 0.25,
      ay = Math.sin(t * 0.9 + a.ph * 1.7) * 0.035 + (cy - a.y) * 0.1 + (my / n - a.vy) * 0.25,
      az = Math.cos(t * 0.5 + a.ph * 2.3) * 0.02 + (cz - a.z) * 0.1 + (mz / n - a.vz) * 0.25;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const o = f[j]!,
        dx = a.x - o.x,
        dy = a.y - o.y,
        dz = (a.z - o.z) * 1.5,
        r = (a.len + o.len) * 0.7,
        d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < r * r && d2 > 1e-8) {
        const k = ((r - Math.sqrt(d2)) / r) * 1.4,
          inv = 1 / Math.sqrt(d2);
        ax += dx * inv * k;
        ay += dy * inv * k;
        az += dz * inv * k;
      }
    }
    // soft walls: push back inside the inner 80 %
    const wx = Math.max(0, b.hx - a.len / 2) * 0.8,
      wy = Math.max(0, b.hy - a.len * 0.15) * 0.8,
      wz = Math.max(0, b.hz - a.len * 0.15) * 0.8;
    if (a.x > wx) ax -= (a.x - wx) * 6;
    else if (a.x < -wx) ax -= (a.x + wx) * 6;
    if (a.y > wy) ay -= (a.y - wy) * 6;
    else if (a.y < -wy) ay -= (a.y + wy) * 6;
    if (a.z > wz) az -= (a.z - wz) * 6;
    else if (a.z < -wz) az -= (a.z + wz) * 6;
    a.vx += ax * dt;
    a.vy += ay * dt;
    a.vz += az * dt;
    let s = Math.hypot(a.vx, a.vy, a.vz);
    if (s < 1e-6) {
      a.vx = Math.cos(a.ph) * 1e-3;
      a.vz = Math.sin(a.ph) * 1e-3;
      s = Math.hypot(a.vx, a.vz);
    }
    const want = Math.min(a.spd, Math.max(a.spd * 0.55, s)) / s;
    a.vx *= want;
    a.vy *= want * 0.9; // mostly horizontal
    a.vz *= want * 0.7;
    // the fish's own half length keeps its nose and tail inside the glass (never less than 0 room)
    const mx2 = Math.max(0, b.hx - a.len / 2),
      my2 = Math.max(0, b.hy - a.len * 0.15),
      mz2 = Math.max(0, b.hz - a.len * 0.15);
    a.x = Math.min(mx2, Math.max(-mx2, a.x + a.vx * dt));
    a.y = Math.min(my2, Math.max(-my2, a.y + a.vy * dt));
    a.z = Math.min(mz2, Math.max(-mz2, a.z + a.vz * dt));
  }
}
