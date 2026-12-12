// PURE words for the catch card and the log (no DOM): where, when and under what sky a fish came up.
import type { WeatherState } from '../sky/weather.ts';
import type { WaterType } from './bite.ts';

/** "near Aoba", "off a quiet island" or "on the open sea": a phrase that continues "Caught …". */
export function placeOf(water: WaterType, cityName: string): string {
  if (water === 'city' && cityName) return `near ${cityName}`;
  if (water === 'island' || water === 'city') return 'off a quiet island';
  return 'on the open sea';
}

const HOURS: readonly [number, string][] = [
  [5, 'in the small hours'],
  [7, 'at first light'],
  [11, 'in the morning'],
  [14, 'at midday'],
  [17, 'in the afternoon'],
  [20, 'at dusk'],
  [24, 'by night'],
];
export function hourPhrase(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  return HOURS.find(([to]) => h < to)![1];
}

const SKY: Record<WeatherState, string> = {
  clear: 'under a clear sky',
  haze: 'in a soft haze',
  mist: 'in the mist',
  drizzle: 'in a light drizzle',
  rain: 'in the rain',
  thunder: 'with thunder far off',
  aftercalm: 'in the calm after rain',
};
export const skyPhrase = (w: WeatherState): string => SKY[w];

export const catchSentence = (place: string, hour: number, w: WeatherState): string =>
  `Caught ${place} ${hourPhrase(hour)}, ${skyPhrase(w)}.`;
