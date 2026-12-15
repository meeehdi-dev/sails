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
    .replaceAll('{n}', String((s?.n ?? 0) * 100))
    .replaceAll('{dir}', s?.dir ? DIR_WORDS[s.dir] : '');
}

/** The poem line of step `i` in the home city's voice. */
export function verseOf(f: Poem, i: number): string {
  const t = STEP_TYPES.indexOf(f.steps[i]!.type);
  return fill(VERSES[f.city.theme][HEAD + t * 2 + pick(f.cityId, i, 2)]!, f, i);
}
/** The plain hint of step `i` (shown after a nudge). */
export const hintOf = (f: Poem, i: number): string => fill(HINTS[STEP_TYPES.indexOf(f.steps[i]!.type)]!, f, i);
export const openerOf = (f: Poem): string => fill(VERSES[f.city.theme][0]!, f, -1);
export const closerOf = (f: Poem): string => fill(VERSES[f.city.theme][1]!, f, -1);
