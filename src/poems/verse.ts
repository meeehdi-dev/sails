// PURE verse fill: turns a Poem into poem lines. Deterministic from the poem (cityId + step data), no randomness.
import { hash3 } from '../world/rng.ts';
import { STEP_TYPES, type Poem } from './poem.ts';
import { latLong } from '../ui/mapview.ts';
import { HINTS, ISLES, VERSES } from './verses.ts';

const DIR_WORDS = { W: 'setting sun', E: 'rising sun', N: 'pole star' } as const;
const WAYS = {
  W: ['toward the setting sun', 'toward the sunset', 'with the sunrise behind you', 'on a heading of 270°'],
  E: ['toward the rising sun', 'toward the sunrise', 'with the sunset behind you', 'on a heading of 090°'],
  N: ['toward the pole star', 'toward the north star', 'toward the star of the north', 'on a heading of 000°'],
} as const;
/** Index of the first skeleton in VERSES (after opener, closer). */
const HEAD = 2;

const pick = (key: string, i: number, n: number): number => {
  let h = 0;
  for (let k = 0; k < key.length; k++) h = (h * 31 + key.charCodeAt(k)) | 0;
  return Math.abs(hash3(h, i, 0x7e55)) % n;
};

function fill(text: string, f: Poem, i: number): string {
  const s = f.steps[i];
  const isle = s?.island ? ISLES[s.island.form][pick(s.island.id, i, 2)]! : '';
  return text
    .replaceAll('{isle}', isle)
    .replaceAll('{city}', f.city.name)
    .replaceAll('{dest}', s?.dest?.name ?? '')
    .replaceAll('{n}', spanOf((s?.n ?? 0) * 100))
    .replaceAll('{dir}', s?.dir ? DIR_WORDS[s.dir] : '')
    .replaceAll('{way}', s?.dir ? WAYS[s.dir][pick(f.cityId + '/d', i, 4)]! : '');
}

const POINTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'] as const;
/** True bearing in degrees of an offset: 0 = north (-Z), clockwise. */
const degOf = (dx: number, dz: number): number => ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
const pointIdx = (dx: number, dz: number): number => Math.round(degOf(dx, dz) / 45) % 8;
/** The 8-point compass word of an offset (north is -Z). */
export function pointOf(dx: number, dz: number): string {
  return POINTS[pointIdx(dx, dz)]!;
}
/** Bearing rounded to 5 degrees, three digits like the map. */
const hdg = (dx: number, dz: number): string =>
  `${String((Math.round(degOf(dx, dz) / 5) * 5) % 360).padStart(3, '0')}°`;
const pos = (x: number, z: number): string => latLong(x, z).replace('  ', ', ');

const NUM = ['', 'a', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const num = (k: number): string => NUM[k] ?? String(k); // shortcut: digits past ten (never reached by poem legs)
const CABLE = 185.2,
  MILE = 1852;
/** A distance in sailor's words: half cables under 0.975 nm (min a cable), half miles above. */
export function spanOf(m: number): string {
  const cab = m < 0.975 * MILE;
  const h = Math.max(2, Math.round((m / (cab ? CABLE : MILE)) * 2)), // in halves
    whole = Math.floor(h / 2),
    half = h % 2 === 1,
    unit = cab ? 'cable' : 'mile';
  if (!half) return whole === 1 ? `a ${unit}` : `${num(whole)} ${unit}s`;
  return whole === 1 ? `a ${unit} and a half` : `${num(whole)} and a half ${unit}s`;
}

/** What step `i` is placed relative to: the city, or the previous step's landmark. */
export function anchorOf(f: Poem, i: number): string {
  if (i === 0) return f.city.name;
  const p = f.steps[i - 1]!;
  if (p.island) return ISLES[p.island.form][pick(p.island.id, i - 1, 2)]!;
  return p.dest ? p.dest.name : 'your last mark';
}
const CLAUSES = [
  'It lies {span} {point} of {anchor}.',
  'From {anchor}, sail {point} for {span}.',
  'From {anchor}, sail {span} away from the {back}.',
  'At {anchor}, turn your back to the {back}, and sail {span}.',
  'From that place, {anchor} will be {span} away, to the {back}.',
  'From {anchor}, steer {hdg} for {span}.',
  'At {anchor}, turn until your compass shows {hdg}, and sail {span}.',
  'You will find the place at {pos}.',
];
const FINALES = [
  'A lantern waits on the open water, {span} {point} of {anchor}.',
  'From {anchor}, sail {span} away from the {back}. A lantern waits there.',
  'At the lantern, {anchor} will be {span} away, to the {back}.',
  'A lantern waits on the open water at {pos}.',
];
/** Fill a clause template for target (x, z) seen from (ax, az). */
function clause(t: string, ax: number, az: number, x: number, z: number, anchor: string): string {
  const dx = x - ax,
    dz = z - az;
  return t
    .replaceAll('{span}', spanOf(Math.hypot(dx, dz)))
    .replaceAll('{point}', pointOf(dx, dz))
    .replaceAll('{back}', POINTS[(pointIdx(dx, dz) + 4) % 8]!)
    .replaceAll('{hdg}', hdg(dx, dz))
    .replaceAll('{pos}', pos(x, z))
    .replaceAll('{anchor}', anchor);
}
const lies = (f: Poem, i: number, t: number): string => {
  const a = i === 0 ? f.city : f.steps[i - 1]!,
    b = f.steps[i]!;
  return ' ' + clause(CLAUSES[t]!, a.x, a.z, b.x, b.z, anchorOf(f, i));
};
const rel = (f: Poem, i: number): string =>
  f.steps[i]!.type === 'bearing' ? '' : lies(f, i, pick(f.cityId + '/w', i, 8));

/** The revealed finale line, relative to the last step. */
export function finaleOf(f: Poem): string {
  const n = f.steps.length,
    a = f.steps[n - 1]!;
  return clause(FINALES[pick(f.cityId + '/f', 0, 4)]!, a.x, a.z, f.finale.x, f.finale.z, anchorOf(f, n));
}

/** The poem line of step `i` in the home city's voice. */
export function verseOf(f: Poem, i: number): string {
  const t = STEP_TYPES.indexOf(f.steps[i]!.type);
  return fill(VERSES[f.city.theme][HEAD + t * 2 + pick(f.cityId, i, 2)]!, f, i) + rel(f, i);
}
/** The plain hint of step `i` (shown after a nudge). */
export const hintOf = (f: Poem, i: number): string =>
  fill(HINTS[STEP_TYPES.indexOf(f.steps[i]!.type)]!, f, i) + (f.steps[i]!.type === 'bearing' ? '' : lies(f, i, 0));
export const openerOf = (f: Poem): string => fill(VERSES[f.city.theme][0]!, f, -1);
export const closerOf = (f: Poem): string => fill(VERSES[f.city.theme][1]!, f, -1);
