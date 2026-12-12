// Demo stamps for ?debug&stampbook: every theme once (the first one "date unknown", like a legacy entry) plus one of each bonus kind.
import { THEME_IDS, THEMES } from '../world/themes.ts';
import { WORLD_EPOCH_MS } from '../world/clock.ts';
import type { StampView } from './stamps.ts';

export function demoStamps(): StampView[] {
  const base = WORLD_EPOCH_MS + 5.3 * 86_400_000;
  const out: StampView[] = THEME_IDS.map((t, i) => {
    const n = THEMES[t].names;
    const at = i === 0 ? null : base + i * 7_300_000;
    const hour = at === null ? null : (i * 5.37 + 3) % 24;
    return {
      key: `demo:${t}`,
      kind: 'city',
      id: t,
      name: n.pre[i % n.pre.length]! + (i % 2 ? n.mid[0]! : '') + n.suf[i % n.suf.length]!,
      theme: t,
      at,
      hour,
      moon: at === null ? null : (i * 0.13) % 1,
    };
  });
  (['request', 'bottle', 'festival', 'secret'] as const).forEach((kind, i) =>
    out.push({
      key: `demo:${kind}`,
      kind,
      id: kind,
      name: { request: 'Delivery', bottle: 'Bottle', festival: 'Festival', secret: 'Hidden cove' }[kind],
      theme: null,
      at: base + (20 + i) * 3_600_000,
      hour: (i * 6 + 8.5) % 24,
      moon: (0.1 + i * 0.22) % 1,
    }),
  );
  return out;
}
