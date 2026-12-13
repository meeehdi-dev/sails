// PURE label text for a lantern. `by` is null for your own.
export function agoText(sec: number): string {
  const m = Math.floor(sec / 60);
  if (m < 1) return 'just now';
  if (m < 60) return m === 1 ? 'a minute ago' : `${m} minutes ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return h === 1 ? 'an hour ago' : `${h} hours ago`;
  return `${Math.floor(h / 24)} days ago`;
}

export const lanternLabel = (by: string | null, ageSec: number): string =>
  `Lantern released by ${by ?? 'you'}, ${agoText(ageSec)}`;
