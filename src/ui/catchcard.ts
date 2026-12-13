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
  /** Id of the catch this card shows (the late "first" ack only belongs on the card of its own catch). */
  catchId?: string;
  /** Small plain line under the card ("A new kind for your log."). */
  note: string;
}
export interface CatchCard {
  readonly isOpen: boolean;
  show(info: CatchInfo, decide: (keep: boolean) => void): void;
  /** Id of the catch on the open card, else null. */
  readonly shownCatchId: string | null;
  /** Replaces the small note line of the open card (the server's "you're the first" ack arrives late). */
  setNote(text: string): void;
}

export function createCatchCard(letter: Letter): CatchCard {
  let open = false,
    sheet: HTMLElement | null = null,
    shown: string | null = null;
  function show(info: CatchInfo, decide: (keep: boolean) => void): void {
    open = true;
    shown = info.catchId ?? null;
    let decided = false;
    const choose = (keep: boolean): void => {
      if (decided) return;
      decided = true;
      open = false;
      shown = null;
      decide(keep);
    };
    const art = el('div', 'lt-art');
    queueMicrotask(() => void (sheet = art.parentElement)); // letter.show appends the art to its sheet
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
    get shownCatchId() {
      return open ? shown : null;
    },
    show,
    setNote(text) {
      if (!open || !sheet) return;
      let n = sheet.querySelector('.lt-note');
      if (!n) {
        n = el('p', 'lt-note');
        n.setAttribute('role', 'status');
        sheet.insertBefore(n, sheet.querySelector('.lt-actions'));
      }
      n.textContent = text;
    },
  };
}
