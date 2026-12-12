// PURE city discovery: fires once when the boat comes near a city's shore, re-arms once it has left.
import type { NearestCity } from './query.ts';
import type { ThemeId } from './themes.ts';

/** Enter within this distance of the shoreline (m). */
export const ENTER_DIST = 150;
/** Re-arm beyond this distance (m); also the range callers should query nearestCity with. */
export const REARM_DIST = 350;

export interface DiscoveryEvent {
  kind: 'discovered' | 'approach' | 'left';
  id: string;
  name: string;
  theme: ThemeId;
}

export interface Discovery {
  /** Switch to another seed's known set of city ids; re-arms everything. */
  reset(known: Iterable<string>): void;
  /** Feed the nearest city within REARM_DIST (null when none). Returns the shared event, or null. */
  update(city: NearestCity | null): DiscoveryEvent | null;
}

export function createDiscovery(): Discovery {
  const seen = new Set<string>();
  const event: DiscoveryEvent = { kind: 'approach', id: '', name: '', theme: 'celtic' as ThemeId };
  let locked: string | null = null; // the city we already announced and haven't left
  let atCity = false; // an enter fired and no 'left' yet
  return {
    reset(known) {
      seen.clear();
      for (const id of known) seen.add(id);
      locked = null;
      atCity = false;
    },
    update(city) {
      if (!city || city.dist > REARM_DIST) {
        locked = null;
        if (!atCity) return null;
        atCity = false;
        event.kind = 'left';
        return event;
      }
      if (locked !== null && locked !== city.id) locked = null; // another city is nearest now
      if (locked === city.id || city.dist > ENTER_DIST) return null;
      locked = city.id;
      atCity = true;
      event.kind = seen.has(city.id) ? 'approach' : 'discovered';
      event.id = city.id;
      event.name = city.name;
      event.theme = city.theme;
      seen.add(city.id);
      return event;
    },
  };
}
