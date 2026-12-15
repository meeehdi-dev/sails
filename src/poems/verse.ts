// PURE verse fill: turns a Poem into poem lines. Deterministic from the poem (cityId + step data), no randomness.
import { hash3 } from '../world/rng.ts';
import { STEP_TYPES, type Poem } from './poem.ts';
import { HINTS, ISLES, VERSES } from './verses.ts';

const DIR_WORDS = { W: 'setting sun', E: 'rising sun', N: 'pole star' } as const;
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
    .replaceAll('{dir}', s?.dir ? DIR_WORDS[s.dir] : '');
}

const POINTS = ['north', "nor'east", 'east', "sou'east", 'south', "sou'west", 'west', "nor'west"] as const;
/** The 8-point compass word of an offset (north is -Z). */
export function pointOf(dx: number, dz: number): string {
  const a = Math.atan2(dx, -dz); // 0 = north, clockwise
  return POINTS[Math.round(a / (Math.PI / 4) + 8) % 8]!;
}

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
const lies = (f: Poem, i: number): string => {
  const a = i === 0 ? f.city : f.steps[i - 1]!,
    b = f.steps[i]!;
  return ` It lies ${spanOf(Math.hypot(b.x - a.x, b.z - a.z))} ${pointOf(b.x - a.x, b.z - a.z)} of ${anchorOf(f, i)}.`;
};
const rel = (f: Poem, i: number): string => (f.steps[i]!.type === 'bearing' ? '' : lies(f, i));

/** The revealed finale line, relative to the last step. */
export function finaleOf(f: Poem): string {
  const n = f.steps.length,
    a = f.steps[n - 1]!,
    dx = f.finale.x - a.x,
    dz = f.finale.z - a.z;
  return `A lantern waits in open water, ${spanOf(Math.hypot(dx, dz))} ${pointOf(dx, dz)} of ${anchorOf(f, n)}.`;
}

/** The poem line of step `i` in the home city's voice. */
export function verseOf(f: Poem, i: number): string {
  const t = STEP_TYPES.indexOf(f.steps[i]!.type);
  return fill(VERSES[f.city.theme][HEAD + t * 2 + pick(f.cityId, i, 2)]!, f, i) + rel(f, i);
}
/** The plain hint of step `i` (shown after a nudge). */
export const hintOf = (f: Poem, i: number): string =>
  fill(HINTS[STEP_TYPES.indexOf(f.steps[i]!.type)]!, f, i) + rel(f, i);
export const openerOf = (f: Poem): string => fill(VERSES[f.city.theme][0]!, f, -1);
export const closerOf = (f: Poem): string => fill(VERSES[f.city.theme][1]!, f, -1);
