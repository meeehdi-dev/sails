/**
 * Catch card: a page from the field notebook for a fish that just came up. Built on the shared letter overlay
 * (focus trap, Esc, Tab). Keep adds it to the log; Release puts it back. Closing it any other way (Esc) keeps it:
 * there is no way to lose a fish by accident. The drawing is the same ink plate as the fish log (ui/fish-art.ts).
 */
import type { Species } from '../fishing/species.ts';
import { fishSvg } from './fish-art.ts';
import type { Letter } from './letter.ts';
import { el } from './shell.ts';

export interface CatchInfo {
  species: Species;
  cm: number;
  /** "Caught near Aoba at dusk, under a clear sky." */
  sentence: string;
  /** Small plain line under the card ("A new kind for your log."). */
  note: string;
}
export interface CatchCard {
  readonly isOpen: boolean;
  show(info: CatchInfo, decide: (keep: boolean) => void): void;
}

export function createCatchCard(letter: Letter): CatchCard {
  let open = false;
  function show(info: CatchInfo, decide: (keep: boolean) => void): void {
    open = true;
    let decided = false;
    const choose = (keep: boolean): void => {
      if (decided) return;
      decided = true;
      open = false;
      decide(keep);
    };
    const art = el('div', 'lt-art');
    art.innerHTML = fishSvg(info.species.shape, `${info.species.name}, ${info.cm} centimetres`, {
      id: 'cc',
      ruler: true,
    });
    letter.show(
      {
        title: info.species.name,
        art,
        lines: [`${info.cm} cm`, info.sentence],
        note: info.note,
        closeLabel: null,
        actions: [
          { label: 'Keep', primary: true, run: () => choose(true) },
          { label: 'Release', run: () => choose(false) },
        ],
      },
      // Esc or a click outside closes without an action: keep it. (The action's run comes right after this callback.)
      () => queueMicrotask(() => choose(true)),
    );
  }
  return {
    get isOpen() {
      return open;
    },
    show,
  };
}
