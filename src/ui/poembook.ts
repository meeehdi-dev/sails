/** Poems: the stampbook's third tab. One page per poem heard: the city and its theme, the opener, the verses solved so far in ink, the one being sought faded (the finale line, once every step is solved; with a plainer hint once the poem has stirred), the closer and a gold stamp once the lantern is found. */
import { wobble } from '../stamps/layout.ts';
import { THEMES, type ThemeId } from '../world/themes.ts';
import { el } from './shell.ts';
import { stampSvg } from './stamp-art.ts';

export interface PoemEntry {
  cityId: string;
  name: string;
  theme: ThemeId;
  /** e.g. "a Celtic harbour". */
  label: string;
  opener: string;
  /** Solved verses, in order. */
  verses: string[];
  /** The verse being sought; the finale line once every step is solved but not found; null once found. */
  current: string | null;
  /** Plainer hint for the current verse, once nudged. */
  hint: string | null;
  total: number;
  closer: string | null;
  found: boolean;
}

/** The page of poem `i` (or the blank/empty-state page when there is none). `poems` is the whole list. */
export function poemPage(poems: readonly PoemEntry[], i: number): HTMLElement {
  const p = el('div', 'sb-sheet sb-blank fb-page');
  const e = poems[i];
  if (!e) {
    if (poems.length === 0 && i === 0) {
      p.append(
        el('h2', 'sb-title', 'Poems'),
        el('p', 'sb-note', 'Dock at a harbour and press F to hear its poem. Each verse is a road across the sea.'),
      );
    }
    return p;
  }
  p.setAttribute('role', 'group');
  p.setAttribute('aria-label', `Poem of ${e.name}`);
  p.dataset.theme = e.theme;
  const head = el('div', 'fb-head');
  const chip = el('span', 'fb-chip');
  chip.style.background = THEMES[e.theme].stamp.ink; // same ink the map draws this poem's legs in
  chip.setAttribute('aria-hidden', 'true');
  const row = el('div', 'fb-row');
  row.append(chip, el('h2', 'sb-title fb-name', e.name));
  head.append(row, el('span', 'fb-theme', e.label));
  if (e.found) {
    const stamp = el('div', 'fb-stamp');
    stamp.setAttribute('role', 'img');
    stamp.setAttribute('aria-label', 'Poem found');
    const key = `poem:${e.cityId}`;
    stamp.appendChild(
      stampSvg(
        {
          key,
          kind: 'city',
          id: e.cityId,
          name: e.name,
          theme: e.theme,
          at: null,
          hour: null,
          moon: null,
          ink: '#b07d12',
        },
        wobble(key),
      ),
    );
    head.appendChild(stamp);
  }
  const ol = el('ol', 'fb-verses');
  for (const v of e.verses) ol.appendChild(el('li', 'fb-verse', v));
  if (e.current !== null) {
    const li = el('li', 'fb-verse fb-now', e.current);
    if (e.hint) li.appendChild(el('span', 'fb-hint', e.hint));
    ol.appendChild(li);
    if (e.verses.length + 1 < e.total) ol.appendChild(el('li', 'fb-verse fb-later', '…'));
  }
  p.append(head, el('p', 'fb-opener', e.opener), ol);
  if (e.closer) p.appendChild(el('p', 'fb-closer', e.closer));
  p.appendChild(el('span', 'sb-folio', String(i + 1)));
  return p;
}
