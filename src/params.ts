import { CARGO_KINDS, type Cargo } from './requests/requests.ts';
import { BOTTLE_KINDS, type BottleKind } from './bottles/content.ts';
import { isBoatId } from './boat/catalog.ts';
import { QUALITIES, type Quality } from './settings.ts';
import { THEME_IDS, type ThemeId } from './world/themes.ts';
import { WEATHER_STATES, type WeatherState } from './sky/weather.ts';
import { LAST_STAGE, MAX_WATER } from './plant/growth.ts';
import { speciesById } from './plant/species.ts';
import { parseSeed } from './world/rng.ts';
import { SECRET_KINDS, type SecretKind } from './world/secrets.ts';

/** Every field is null when the URL doesn't give it. */
export interface Params {
  debug: boolean;
  /** Skip the title screen and start sailing (dev / screenshots). */
  autostart: boolean;
  /** ?hour=<0..24>: debug clock offset (the clock keeps running from there). */
  hour: number | null;
  /** ?moon=<0..1>: debug clock offset to this lunar phase (0 new, 0.5 full). */
  moon: number | null;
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
  /** ?debug&bottle[=letter|song|light]: a bottle floats ahead of the boat at once; ?bottledist=<m> (default 150). Never saved. */
  bottle: BottleKind | 'any' | null;
  bottleDist: number | null;
  /** ?debug&bottleopen (with ?bottle): the found letter opens at once, as if picked up (screenshots). */
  bottleOpen: boolean;
  /** ?debug&bottlethrow: throw a bottle behind the start position at once and post it even when teleported (two-profile test). */
  bottleThrow: boolean;
  /** ?debug&bottleremote: fetch and claim player bottles even when teleported; one floats ahead as soon as one is in range. */
  bottleRemote: boolean;
  /** ?debug&cairn=<n>: every cairn is filled with n demo stones from fake names (never saved); ?cairnfocus=<0..1> enters focus at once, the climb held at that fraction. */
  cairn: number | null;
  cairnFocus: number | null;
  /** ?debug&lanterns=<n>: n demo lanterns float around the boat (never saved). */
  lanterns: number;
  /** ?debug&lanternrelease: release a lantern at the first dock prompt (and post it even when teleported). */
  lanternRelease: boolean;
  /** ?debug&request[=parcel|plant|cat|fisherman]: every dock arrival offers a request (this cargo, or random). Nothing is saved. */
  request: Cargo | 'any' | null;
  /** ?debug&requestopen (with ?request): the invitation letter opens on arrival (screenshots). */
  requestOpen: boolean;
  /** ?debug&cargo=parcel,cat,...: these start aboard (up to 3), as accepted requests. Nothing is saved. */
  cargo: Cargo[];
  /** ?debug&secret=cove|wreck|arch: start beside the nearest hidden spot of that kind (never saved). */
  secret: SecretKind | null;
  /** ?debug&cabin: start sailing and open the cabin (pause menu) at once (screenshots). */
  cabin: boolean;
  /** ?debug&fish=cast|bite: cast at once (bite: a bite is waiting, held until you press). Never saved. */
  fish: 'cast' | 'bite' | null;
  /** ?debug&catch=<species id>: the catch card opens at once for this species (or a random one). Never saved. */
  catchId: string | null;
  /** ?debug&fishlog: the fish log and the aquarium show a demo log (about two thirds caught). Never saved. */
  fishlog: boolean;
  /** ?debug&fishlogopen[=<species id>]: the fish log book opens at once (on that species, else the first not caught). */
  fishlogOpen: string | null;
  /** ?debug&fishzoo: a gallery of every species in 3D. */
  fishzoo: boolean;
  /** ?debug&plant=<species id>[:<stage 0-5>[:<water 0-8>]]: the sill plant is this (never saved); ?debug&plantpanel opens the panel. */
  plant: { species: string; stage: number; water: number } | null;
  plantPanel: boolean;
  /** ?debug&stampbook&almanac: the stampbook opens on the almanac tab (screenshots). */
  almanac: boolean;
  /** ?debug&festival=<themeId>: the world clock jumps to 23:00 on that theme's festival night (never saved). */
  festival: ThemeId | null;
  /** ?debug&twinkle: a hidden star twinkles now (any hour, any weather). */
  twinkle: boolean;
  /** ?debug&telescope[=hold]: the telescope is raised on start (hold: aimed at the star, progress stuck at 60 %). */
  telescope: 'open' | 'hold' | 'wide' | null;
  /** ?debug&sky=<n>: n stars already found, filling constellations in order (never saved). */
  sky: number | null;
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
    autostart: q.has('autostart'),
    hour: num('hour'),
    moon: num('moon'),
    weather: WEATHER_STATES.find((v) => v === q.get('weather')) ?? null,
    x: num('x'),
    z: num('z'),
    yaw: num('yaw'),
    pitch: num('pitch'),
    camyaw: num('camyaw'),
    dist: num('dist'),
    seed: q.get('seed')?.trim() ? parseSeed(q.get('seed')!) : null,
    boat: isBoatId(q.get('boat')) ? q.get('boat') : null,
    shadows: q.get('shadows') === '0' ? false : q.get('shadows') === '1' ? true : null,
    sunShadow: q.get('sunshadow') !== '0',
    lampShadow: q.get('lampshadow') !== '0',
    chartsDemo: q.has('debug') && q.get('charts') === 'demo',
    stampbook: q.has('stampbook') ? Math.max(1, Math.floor(num('stampbook') ?? 0)) - 1 : null,
    bottle: q.has('debug') && q.has('bottle') ? (BOTTLE_KINDS.find((k) => k === q.get('bottle')) ?? 'any') : null,
    bottleDist: q.has('debug') ? num('bottledist') : null,
    bottleOpen: q.has('debug') && q.has('bottleopen'),
    bottleThrow: q.has('debug') && q.has('bottlethrow'),
    bottleRemote: q.has('debug') && q.has('bottleremote'),
    cairn: q.has('debug') && q.has('cairn') ? Math.min(20000, Math.max(1, Math.floor(num('cairn') ?? 1))) : null,
    cairnFocus: q.has('debug') && q.has('cairnfocus') ? Math.min(1, Math.max(0, num('cairnfocus') ?? 1)) : null,
    lanterns: q.has('debug') ? Math.min(96, Math.max(0, Math.floor(num('lanterns') ?? 0))) : 0,
    lanternRelease: q.has('debug') && q.has('lanternrelease'),
    request: q.has('debug') && q.has('request') ? (CARGO_KINDS.find((k) => k === q.get('request')) ?? 'any') : null,
    requestOpen: q.has('debug') && q.has('requestopen'),
    cargo: q.has('debug')
      ? (q.get('cargo') ?? '')
          .split(',')
          .filter((k): k is Cargo => CARGO_KINDS.includes(k as Cargo))
          .slice(0, 3)
      : [],
    secret: q.has('debug') ? (SECRET_KINDS.find((k) => k === q.get('secret')) ?? null) : null,
    cabin: q.has('debug') && (q.has('cabin') || q.has('plantpanel')),
    fish: q.has('debug') ? (q.get('fish') === 'bite' ? 'bite' : q.get('fish') === 'cast' ? 'cast' : null) : null,
    catchId: q.has('debug') && q.has('catch') ? (q.get('catch') ?? '') : null,
    fishlog: q.has('debug') && (q.has('fishlog') || q.has('fishlogopen')),
    fishlogOpen: q.has('debug') && q.has('fishlogopen') ? (q.get('fishlogopen') ?? '') : null,
    fishzoo: q.has('debug') && q.has('fishzoo'),
    plant: q.has('debug') && q.has('plant') ? parsePlant(q.get('plant') ?? '') : null,
    plantPanel: q.has('debug') && q.has('plantpanel'),
    almanac: q.has('debug') && q.has('almanac'),
    twinkle: q.has('debug') && (q.has('twinkle') || q.has('telescope')),
    telescope:
      q.has('debug') && q.has('telescope')
        ? q.get('telescope') === 'hold'
          ? 'hold'
          : q.get('telescope') === 'wide'
            ? 'wide'
            : 'open'
        : null,
    sky: q.has('debug') && q.has('sky') ? Math.max(0, Math.floor(num('sky') ?? 0)) : null,
    festival: q.has('debug') ? (THEME_IDS.find((v) => v === q.get('festival')) ?? null) : null,
    // a forced festival also forces the city theme, so the town you sail up to is the one celebrating
    city:
      THEME_IDS.find((v) => v === q.get('city')) ??
      (q.has('debug') ? THEME_IDS.find((v) => v === q.get('festival')) : undefined) ??
      null,
    quality: QUALITIES.find((v) => v === q.get('quality')) ?? null,
  };
}
