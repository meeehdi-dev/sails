import { isBoatId } from './boat/catalog.ts';
import { QUALITIES, type Quality } from './settings.ts';
import { THEME_IDS, type ThemeId } from './world/themes.ts';
import { WEATHER_STATES, type WeatherState } from './sky/weather.ts';
import { LAST_STAGE, MAX_WATER } from './plant/growth.ts';
import { speciesById } from './plant/species.ts';
import { FORMS, type Form } from './world/gen.ts';
import { parseSeed } from './world/rng.ts';

/** Every field is null when the URL doesn't give it. */
export interface Params {
  debug: boolean;
  /** ?post=0: the whole post stack and godrays off (before/after screenshots). */
  post: boolean;
  /** ?debug&announce=<n>: n demo announcements at once (screenshots). */
  announce: number;
  /** Skip the title screen and start sailing (dev / screenshots). */
  autostart: boolean;
  /** ?hour=<0..24>: debug clock offset (the clock keeps running from there). */
  hour: number | null;
  /** ?moon=<0..1>: debug clock offset to this lunar phase (0 new, 0.5 full). */
  moon: number | null;
  /** ?debug&wind=<0..1>: multiplies the wind cap (0 forces a calm). */
  wind: number | null;
  /** ?weather=<state>: fixed weather (debug). */
  weather: WeatherState | null;
  x: number | null;
  z: number | null;
  yaw: number | null;
  /** ?seed=<n|text>: dev-only world; never saved. */
  seed: number | null;
  /** Camera orbit pitch. */
  pitch: number | null;
  /** Camera orbit yaw (screenshots; also freezes the orbit decay). */
  camyaw: number | null;
  /** Camera orbit pitch in rad (screenshots; negative looks up from below). */
  campitch: number | null;
  /** Camera orbit distance (screenshots). */
  dist: number | null;
  /** Dev override of the saved quality setting. */
  quality: Quality | null;
  /** Dev override of the saved boat id. */
  boat: string | null;
  /** ?shadows=0|1: force shadows off / on (on even at low quality). */
  shadows: boolean | null;
  /** ?sunshadow=0 / ?lampshadow=0 (debug): disable the sun/moon shadow pass / the lamp cube, to isolate the other. */
  sunShadow: boolean;
  lampShadow: boolean;
  /** ?debug&charts=demo: show demo chart marks (never saved). */
  chartsDemo: boolean;
  /** ?stampbook[=<page>]: open the stampbook on start at that 1-based page (dev); with ?debug it shows demo stamps. */
  stampbook: number | null;
  /** ?debug&cairn=<n>: every cairn is filled with n demo stones from fake names (never saved); ?cairnfocus=<0..1> enters focus at once, the climb held at that fraction. */
  cairn: number | null;
  cairnFocus: number | null;
  /** ?debug&form=<form>: start beside the nearest island formation of that form (never saved). */
  form: Form | null;
  /** ?debug&throttle=<-0.2..1>: the boat starts at this throttle (screenshots). */
  throttle: number | null;
  /** ?debug&cabin: start sailing and open the cabin (pause menu) at once (screenshots). */
  cabin: boolean;
  /** ?debug&boats=<n>: open the toy-boat picker on boat n (1-based) at the title (screenshots). */
  boats: number | null;
  /** ?debug&plant=<species id>[:<stage 0-5>[:<water 0-8>]]: the sill plant is this (never saved); ?debug&plantfocus opens the plant view. */
  plant: { species: string; stage: number; water: number } | null;
  plantFocus: boolean;
  /** ?debug&stampbook&almanac: the stampbook opens on the almanac tab (screenshots). */
  almanac: boolean;
  /** ?debug&stampbook&poems=<solved steps, 9 = found>: the stampbook opens on the Poems tab with the nearest city's poem (screenshots). */
  poems: number | null;
  /** ?debug&poems&stir: the demo poem starts stirred, so the chart shows its search circle (screenshots). */
  stir: boolean;
  /** ?debug&festival=<themeId>: the world clock jumps to 23:00 on that theme's festival night (never saved). */
  festival: ThemeId | null;
  /** ?debug&aurora: the aurora is shown at full strength at night, whatever the schedule and weather (screenshots). */
  aurora: boolean;
  /** ?debug&beam=toward|away: every lighthouse beam is held pointing at / away from the boat (screenshots). */
  beam: 'toward' | 'away' | null;
  /** ?debug&strike: with thunder weather, a strike pinned at 1.5 km every 8 s (screenshots; audio follows). */
  strike: boolean;
  /** ?city=<themeId>: force every city island to this theme (debug). */
  city: ThemeId | null;
}

function parsePlant(v: string): Params['plant'] {
  const [id = '', st = '', w = ''] = v.split(':');
  const species = id === 'empty' || speciesById(id) ? id : 'bougainvillea';
  const n = (t: string, hi: number): number => Math.min(hi, Math.max(0, Math.floor(Number(t)) || 0));
  return { species, stage: n(st, LAST_STAGE), water: n(w, MAX_WATER) };
}

export function parseParams(search: string): Params {
  const q = new URLSearchParams(search);
  const num = (k: string): number | null => {
    const v = q.get(k);
    if (v === null || v.trim() === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    debug: q.has('debug'),
    post: q.get('post') !== '0',
    announce: q.has('debug') ? Math.max(0, Math.floor(num('announce') ?? 0)) : 0,
    autostart: q.has('autostart'),
    hour: num('hour'),
    moon: num('moon'),
    wind: q.has('debug') && q.has('wind') ? Math.min(1, Math.max(0, num('wind') ?? 1)) : null,
    weather: WEATHER_STATES.find((v) => v === q.get('weather')) ?? null,
    x: num('x'),
    z: num('z'),
    yaw: num('yaw'),
    pitch: num('pitch'),
    camyaw: num('camyaw'),
    campitch: num('campitch'),
    dist: num('dist'),
    seed: q.get('seed')?.trim() ? parseSeed(q.get('seed')!) : null,
    boat: isBoatId(q.get('boat')) ? q.get('boat') : null,
    shadows: q.get('shadows') === '0' ? false : q.get('shadows') === '1' ? true : null,
    sunShadow: q.get('sunshadow') !== '0',
    lampShadow: q.get('lampshadow') !== '0',
    chartsDemo: q.has('debug') && q.get('charts') === 'demo',
    stampbook: q.has('stampbook') ? Math.max(1, Math.floor(num('stampbook') ?? 0)) - 1 : null,
    cairn: q.has('debug') && q.has('cairn') ? Math.min(20000, Math.max(1, Math.floor(num('cairn') ?? 1))) : null,
    cairnFocus: q.has('debug') && q.has('cairnfocus') ? Math.min(1, Math.max(0, num('cairnfocus') ?? 1)) : null,
    form: q.has('debug') ? (FORMS.find((v) => v === q.get('form')) ?? null) : null,
    throttle: q.has('debug') && q.has('throttle') ? Math.min(1, Math.max(-0.2, num('throttle') ?? 0)) : null,
    cabin: q.has('debug') && (q.has('cabin') || q.has('plantfocus')),
    boats: q.has('debug') && q.has('boats') ? Math.max(1, Math.floor(num('boats') ?? 1)) - 1 : null,
    plant: q.has('debug') && q.has('plant') ? parsePlant(q.get('plant') ?? '') : null,
    plantFocus: q.has('debug') && q.has('plantfocus'),
    almanac: q.has('debug') && q.has('almanac'),
    poems: q.has('debug') && q.has('poems') ? Math.max(0, Math.floor(num('poems') ?? 0)) : null,
    stir: q.has('debug') && q.has('stir'),
    festival: q.has('debug') ? (THEME_IDS.find((v) => v === q.get('festival')) ?? null) : null,
    aurora: q.has('debug') && q.has('aurora'),
    beam: q.has('debug') ? (q.get('beam') === 'toward' ? 'toward' : q.get('beam') === 'away' ? 'away' : null) : null,
    strike: q.has('debug') && q.has('strike'),
    // a forced festival also forces the city theme, so the town you sail up to is the one celebrating
    city:
      THEME_IDS.find((v) => v === q.get('city')) ??
      (q.has('debug') ? THEME_IDS.find((v) => v === q.get('festival')) : undefined) ??
      null,
    quality: QUALITIES.find((v) => v === q.get('quality')) ?? null,
  };
}
