/**
 * "Fish of the sea": the field guide, one page per species, two pages to a spread. A fish not caught yet is a pencilled
 * silhouette and a vague hint; a caught one is the ink drawing with the first date, place and weather, the count and the biggest.
 * Built on the stampbook's book frame (stampbook.css). While open it owns Esc, arrows and Tab (capture phase).
 *
 *   const log = createFishLog({ getEntries, play, canOpen, onChange });
 *   log.open('moon-opah');   // the page of that species (the aquarium does this); no id = the first page with room
 */
import type { WireFish } from '../shared/fish.ts';
import type { FishEntry } from '../fishing/log.ts';
import { SPECIES, type Rarity, type Species } from '../fishing/species.ts';
import { catchSentence } from '../fishing/text.ts';
import { fishSvg } from './fish-art.ts';
import { createBookShell } from './bookshell.ts';
import { el } from './shell.ts';
import { dateText } from './stamp-art.ts';
import './fishlog.css';

export interface FishLogOptions {
  getEntries(): readonly FishEntry[];
  /** What the sea knows: per species the first catcher and the count by all sailors (empty offline). */
  getWorld?(): ReadonlyMap<string, WireFish>;
  play(sound: 'page-turn'): void;
  canOpen(): boolean;
  onChange?(open: boolean): void;
}
export interface FishLog {
  readonly isOpen: boolean;
  open(speciesId?: string): void;
  /** Returns true if it was open. */
  close(): boolean;
  /** Paints again (the world counts arrived while the book is open). */
  repaint(): void;
  destroy(): void;
}

const RARITY: Record<Rarity, { label: string; mark: string }> = {
  common: { label: 'Common', mark: '●' },
  conditional: { label: 'Uncommon: only in the right moment', mark: '◆◆' },
  legend: { label: 'Legend', mark: '★★★' },
};
const pad = (n: number): string => String(n).padStart(2, '0');

export function createFishLog(o: FishLogOptions): FishLog {
  let entries = new Map<string, FishEntry>(),
    uid = 0;
  const tally = el('p', 'fl-tally');
  const shell = createBookShell({
    cls: 'fl',
    label: 'Fish of the sea',
    spreads: () => Math.ceil(SPECIES.length / 2),
    canOpen: () => o.canOpen(),
    onTurn: () => o.play('page-turn'),
    ...(o.onChange ? { onChange: (v: boolean) => o.onChange?.(v) } : {}),
    paint(i, left, right) {
      left.replaceChildren(page(i * 2));
      right.replaceChildren(page(i * 2 + 1));
      const n = SPECIES.filter((s) => entries.has(s.id)).length;
      tally.textContent = `${n} of ${SPECIES.length} found`;
      shell.live.textContent = `Pages ${i * 2 + 1} and ${i * 2 + 2} of ${SPECIES.length}. ${tally.textContent}`;
    },
  });
  shell.book.appendChild(tally);

  function page(index: number): HTMLElement {
    const sp: Species | undefined = SPECIES[index];
    const p = el('div', 'sb-sheet fl-sheet');
    if (!sp) return p;
    const e = entries.get(sp.id);
    p.setAttribute('role', 'group');
    p.setAttribute('aria-label', e ? `${sp.name}, caught` : `Page ${index + 1}, not caught yet`);
    p.classList.toggle('fl-unknown', !e);
    const head = el('div', 'fl-head');
    head.append(el('span', 'fl-no', `No. ${pad(index + 1)}`));
    const r = el('span', `fl-rarity fl-${sp.rarity}`, RARITY[sp.rarity].mark);
    r.title = RARITY[sp.rarity].label;
    r.setAttribute('aria-label', RARITY[sp.rarity].label);
    head.appendChild(r);
    const art = el('div', 'fl-art');
    art.innerHTML = fishSvg(sp.shape, e ? `${sp.name}, drawn from life` : 'A fish you have not caught yet', {
      id: `fl${uid++}`,
      silhouette: !e,
      ruler: !!e,
    });
    p.append(head, el('h2', 'sb-title fl-name', e ? sp.name : 'Unknown fish'), art);
    if (e) {
      const date = dateText(e.at),
        kind = el('p', 'fl-kind', RARITY[sp.rarity].label);
      const w = o.getWorld?.().get(sp.id);
      const facts = el('dl', 'fl-facts');
      const row = (k: string, v: string): void => facts.append(el('dt', undefined, k), el('dd', undefined, v));
      row('First caught', date);
      row('Caught', e.count === 1 ? 'once' : `${e.count} times`);
      row('Biggest', `${e.biggest} cm`);
      p.append(kind, el('p', 'fl-first', catchSentence(e.place, e.hour, e.weather)), facts);
      if (w) {
        if (w.first)
          p.append(el('p', 'fl-world', `First caught by ${w.you ? 'you' : w.first.by} · ${dateText(w.first.at)}`));
        p.append(el('p', 'fl-world', `Caught ${w.count === 1 ? 'once' : `${w.count} times`} by all sailors`));
      }
    } else {
      p.append(el('p', 'fl-hint', `\u201c${sp.hint}\u201d`), el('p', 'fl-kind', 'Not caught yet'));
    }
    p.appendChild(el('span', 'sb-folio', String(index + 1)));
    return p;
  }

  return {
    get isOpen() {
      return shell.isOpen;
    },
    open(id) {
      shell.open(() => {
        entries = new Map(o.getEntries().map((e) => [e.id, e]));
        const at = id ? SPECIES.findIndex((s) => s.id === id) : -1;
        return Math.floor(
          (at >= 0
            ? at
            : Math.max(
                0,
                SPECIES.findIndex((s) => !entries.has(s.id)),
              )) / 2,
        );
      });
    },
    close: () => shell.close(),
    repaint() {
      if (shell.isOpen) shell.repaint();
    },
    destroy: () => shell.destroy(),
  };
}
