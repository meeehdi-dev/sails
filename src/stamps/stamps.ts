// Stampbook content, all from the server's per-player record (visits with date, hour and moon): a stamp per visited city,
// per hidden spot found and per festival attended. Nothing is stored in the browser.
import type { VisitRow } from '../shared/discoveries.ts';
import { findIsland } from '../shared/discoveries.ts';
import { SECRET_NAMES, secretById, secretStampId } from '../world/secrets.ts';
import { cityById } from '../world/atlas.ts';
import { FESTIVALS } from '../world/festival.ts';
import type { ThemeId } from '../world/themes.ts';

export type BonusKind = 'festival' | 'secret' | 'isle';

/** What the book draws. */
export interface StampView {
  /** Stable across sessions; seeds the wobble. */
  key: string;
  kind: 'city' | BonusKind;
  id: string;
  name: string;
  theme: ThemeId | null;
  at: number | null;
  hour: number | null;
  moon: number | null;
  ink?: string;
}

const FESTIVAL_INK = '#b07d12';
/** Uninhabited islands have no generated names: the stamp says so. */
export const ISLE_NAME = 'Uncharted isle';

/** Festival keys are `<theme>:<city id>`; the stamp carries the festival's name. */
export const festivalStampId = (theme: ThemeId, cityId: string): string => `${theme}:${cityId}`;

/** All stamps, unordered (the layout orders them). `force` is the ?city theme override. */
export function collectStamps(rows: readonly VisitRow[], seed: number, force: ThemeId | null = null): StampView[] {
  const out: StampView[] = [];
  for (const r of rows) {
    const when = { at: r.at, hour: r.hour, moon: r.moon };
    if (r.kind === 'visit') {
      const c = cityById(r.key, seed, force);
      if (c) out.push({ key: `city:${seed}:${r.key}`, kind: 'city', id: r.key, name: c.name, theme: c.theme, ...when });
    } else if (r.kind === 'pass') {
      if (findIsland(r.key, seed)?.city === false)
        out.push({ key: `isle:${seed}:${r.key}`, kind: 'isle', id: r.key, name: ISLE_NAME, theme: null, ...when });
    } else if (r.kind === 'secret') {
      const q = secretById(r.key, seed, force);
      if (q) {
        const id = secretStampId(q, seed);
        out.push({ key: `secret:${id}`, kind: 'secret', id, name: SECRET_NAMES[q.kind], theme: null, ...when });
      }
    } else if (r.kind === 'festival') {
      const f = FESTIVALS[r.key.split(':')[0] as ThemeId];
      if (f)
        out.push({
          key: `festival:${r.key}`,
          kind: 'festival',
          id: r.key,
          name: f.name,
          theme: null,
          ...when,
          ink: FESTIVAL_INK,
        });
    }
  }
  return out;
}
