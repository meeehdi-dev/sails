// PURE moon-phase glyph and name (phase 0 new, 0.5 full).
const NAMES = [
  'new moon',
  'waxing crescent',
  'first quarter',
  'waxing gibbous',
  'full moon',
  'waning gibbous',
  'last quarter',
  'waning crescent',
];
export const moonName = (phase: number): string => NAMES[Math.round((((phase % 1) + 1) % 1) * 8) % 8]!;

/** SVG path of the lit part of a moon of radius r at (cx, cy); '' when new. */
export function moonPath(phase: number, cx: number, cy: number, r: number): string {
  const p = ((phase % 1) + 1) % 1;
  const c = Math.cos(p * Math.PI * 2);
  if (c > 0.995) return '';
  const waxing = p < 0.5,
    gibbous = c < 0,
    rx = Math.abs(c) * r;
  const outer = waxing ? 1 : 0,
    inner = waxing === gibbous ? 1 : 0;
  const f = (n: number): string => n.toFixed(2);
  return `M${f(cx)} ${f(cy - r)}A${f(r)} ${f(r)} 0 0 ${outer} ${f(cx)} ${f(cy + r)}A${f(rx)} ${f(r)} 0 0 ${inner} ${f(cx)} ${f(cy - r)}Z`;
}
