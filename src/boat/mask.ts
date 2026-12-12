// Pure 2D helpers for the water mask cap (no three): convex hull + inward offset, points as [x, z].
export type P2 = readonly [number, number];

/** Convex hull (Andrew's monotone chain), counter-clockwise in (x, z). */
export function convexHull(pts: readonly P2[]): P2[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: P2, a: P2, b: P2): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (src: P2[]): P2[] => {
    const h: P2[] = [];
    for (const q of src) {
      while (h.length >= 2 && cross(h[h.length - 2]!, h[h.length - 1]!, q) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...half(p), ...half(p.reverse())];
}

/** Move every edge of a CCW convex polygon `d` inward (vertex = intersection of the offset edges). */
export function insetConvex(poly: readonly P2[], d: number): P2[] {
  const n = poly.length;
  return poly.map((v, i) => {
    const a = poly[(i + n - 1) % n]!,
      b = poly[(i + 1) % n]!;
    // CCW: the inward normal of an edge (dx, dz) is (-dz, dx)
    const norm = (p: P2, q: P2): P2 => {
      const dx = q[0] - p[0],
        dz = q[1] - p[1],
        l = Math.hypot(dx, dz) || 1;
      return [-dz / l, dx / l];
    };
    const n1 = norm(a, v),
      n2 = norm(v, b),
      k = d / Math.max(1 + n1[0] * n2[0] + n1[1] * n2[1], 0.2);
    return [v[0] + (n1[0] + n2[0]) * k, v[1] + (n1[1] + n2[1]) * k] as P2;
  });
}
