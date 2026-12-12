// Demo log for `?debug&fishlog`: about two thirds of the species caught (never saved), so the book and the aquarium show a full mix.
import { WORLD_EPOCH_MS } from '../world/clock.ts';
import { WEATHER_STATES } from '../sky/weather.ts';
import type { FishEntry } from './log.ts';
import { SPECIES } from './species.ts';

const PLACES = ['near Aoba', 'on the open sea', 'off a quiet island', 'near Lantern Quay'];

export function demoFish(): FishEntry[] {
  const out: FishEntry[] = [];
  SPECIES.forEach((s, i) => {
    if (i % 3 === 2 && s.rarity !== 'legend') return; // some gaps
    if (s.rarity === 'legend' && i % 2) return;
    out.push({
      id: s.id,
      at: WORLD_EPOCH_MS + (3 + i * 0.7) * 86_400_000,
      hour: (i * 3.7 + 5) % 24,
      place: PLACES[i % PLACES.length]!,
      weather: WEATHER_STATES[i % WEATHER_STATES.length]!,
      count: 1 + ((i * 7) % 9),
      biggest: Math.round(s.cm[0] + (s.cm[1] - s.cm[0]) * (0.55 + ((i * 3) % 5) / 12)),
    });
  });
  return out;
}
