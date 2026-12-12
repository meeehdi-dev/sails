// What happens when a bottle is picked up (or reread): the log, the bonus stamp, the chart reveal, the letter on the paper overlay.
import { addBonus } from '../stamps/stamps.ts';
import type { Letter, LetterAction } from '../ui/letter.ts';
import type { MapMark, SailsMap } from '../ui/map.ts';
import { islandById } from '../world/charting.ts';
import { SHORE } from '../world/shore.ts';
import type { ThemeId } from '../world/themes.ts';
import { bottleText, isSpecial, type Bottle } from './content.ts';
import { addFound, loadLog, type Found } from './log.ts';

/** Extra radius (m) around a revealed city's waterline. */
const REVEAL_PAD = 90;

export interface FindsDeps {
  letter: Letter;
  map: SailsMap;
  getSeed(): number;
  /** False in a dev-seed session: nothing is saved. */
  persist(): boolean;
  playSong(theme: ThemeId): void;
  /** A new stamp was earned (stampbook thunk). */
  stamped(key: string): void;
}
export interface Finds {
  /** `debug`: nothing is saved (drawer, stamp); the reveal mark still shows until reload. */
  receive(b: Bottle, debug?: boolean): void;
  read(f: Found): void;
  /** Rebuilds the reveal marks (light bottles) for the current seed from the saved letters. */
  resetMarks(): void;
}

export function createFinds(d: FindsDeps): Finds {
  const reveal: MapMark[] = [];
  const markOf = (b: Bottle): MapMark | null => {
    if (b.kind !== 'light' || !('templateId' in b.body)) return null;
    const id = b.body.params.island,
      i = id ? islandById(id, d.getSeed()) : null;
    return i && id ? { id, x: i.x, z: i.z, r: i.r * SHORE + REVEAL_PAD } : null;
  };
  function addReveal(b: Bottle): boolean {
    const m = markOf(b);
    if (!m || reveal.some((r) => r.id === m.id)) return false;
    reveal.push(m);
    d.map.setMarks('reveal', reveal); // same array: refreshes the legend
    return true;
  }

  function open(b: Bottle, notes: string[]): void {
    const t = bottleText(b);
    if (!t) return;
    const actions: LetterAction[] = [];
    if (b.kind === 'song' && 'templateId' in b.body) {
      const theme = b.body.params.theme as ThemeId;
      actions.push({ label: 'Play the tune', primary: true, run: () => d.playSong(theme) });
    }
    d.letter.show({ title: t.title, lines: t.lines, sign: t.sign, note: notes.join(' ') || null, actions });
  }

  return {
    receive(b, debug = false) {
      const notes = ['Added to your letters.'];
      const at = Date.now();
      const save = d.persist() && !debug;
      if (!save) notes.length = 0;
      else addFound({ bottle: b, at });
      if (notes.length === 0) notes.push('Debug bottle: not saved.');
      if (addReveal(b)) notes.push('A place is marked on your chart.');
      if (isSpecial(b)) {
        if (save && addBonus({ kind: 'bottle', id: b.id, at })) {
          d.stamped(`bottle:${b.id}`);
          notes.push('A special find: a new stamp for your book.');
        }
      }
      open(b, notes);
    },
    read: (f) => open(f.bottle, []),
    resetMarks() {
      reveal.length = 0;
      for (const f of loadLog()) {
        const m = markOf(f.bottle);
        if (m && !reveal.some((r) => r.id === m.id)) reveal.push(m);
      }
      d.map.setMarks('reveal', reveal);
    },
  };
}
