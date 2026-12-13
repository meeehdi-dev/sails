/**
 * The letters drawer: every bottle found so far, newest first; pick one to read it again on the shared paper overlay.
 * Opened from the pause menu (temporary; the cabin's drawer replaces it). While open it owns Esc and Tab (capture phase).
 */
import { el } from '../ui/shell.ts';
import { createModal } from './modal.ts';
import { bottleText } from './content.ts';
import type { Found } from './log.ts';

export interface DrawerOptions {
  getFound(): readonly Found[];
  /** Requests being carried, shown above the letters. */
  getActive(): readonly { title: string; meta: string }[];
  /** Show one letter again. While it is open the drawer stays put underneath. */
  read(f: Found): void;
  /** The "Write a bottle" button; the writer opens over the drawer. */
  write(): void;
  canOpen(): boolean;
  /** True while the letter overlay is up (it handles Esc first). */
  letterOpen(this: void): boolean;
  onChange?(this: void, open: boolean): void;
}
export interface Drawer {
  readonly isOpen: boolean;
  open(): void;
  close(this: void): boolean;
  destroy(this: void): void;
}

const KIND_LABEL = { letter: 'Letter', hint: 'Hint', song: 'Song', light: 'Light' } as const;
const dateOf = (at: number): string =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function createDrawer(o: DrawerOptions): Drawer {
  const sheet = el('div', 'lt-sheet lt-drawer');
  sheet.setAttribute('aria-labelledby', 'lt-drawer-title');
  const title = el('h2', 'lt-title', 'Letters');
  title.id = 'lt-drawer-title';
  const active = el('div', 'lt-active');
  const list = el('ul', 'lt-list');
  const empty = el(
    'p',
    'lt-empty',
    'No letters yet. A bottle drifts into view every ten minutes or so while you sail.',
  );
  const actions = el('div', 'lt-actions');
  const closeBtn = el('button', 'lt-btn main', 'Close');
  const writeBtn = el('button', 'lt-btn', 'Write a bottle');
  closeBtn.type = writeBtn.type = 'button';
  closeBtn.addEventListener('click', () => modal.close());
  writeBtn.addEventListener('click', () => o.write());
  actions.append(writeBtn, closeBtn);
  sheet.append(title, active, list, empty, actions);
  const modal = createModal(sheet, {
    under: true,
    focusable: 'button',
    skip: o.letterOpen,
    ...(o.onChange && { onChange: o.onChange }),
  });

  function paint(): void {
    const found = o.getFound(),
      carry = o.getActive();
    active.replaceChildren();
    active.hidden = carry.length === 0;
    if (carry.length) {
      active.appendChild(el('h3', 'lt-sub', 'On your deck'));
      for (const c of carry) {
        const p = el('p', 'lt-carry');
        p.append(el('span', 'lt-row-title', c.title), el('span', 'lt-row-meta', c.meta));
        active.appendChild(p);
      }
    }
    list.replaceChildren();
    for (let i = found.length - 1; i >= 0; i--) {
      const f = found[i]!,
        t = bottleText(f.bottle);
      if (!t) continue;
      const li = el('li');
      const b = el('button', 'lt-row');
      b.type = 'button';
      b.append(
        el('span', 'lt-row-title', t.title),
        el(
          'span',
          'lt-row-meta',
          `${f.bottle.from ? `From ${f.bottle.from}` : KIND_LABEL[f.bottle.kind]}, ${dateOf(f.at)}`,
        ),
      );
      b.addEventListener('click', () => o.read(f));
      li.appendChild(b);
      list.appendChild(li);
    }
    empty.hidden = list.childElementCount > 0 || carry.length > 0;
    list.hidden = list.childElementCount === 0;
  }

  return {
    get isOpen() {
      return modal.isOpen;
    },
    open() {
      if (modal.isOpen || !o.canOpen()) return;
      paint();
      modal.open(() => list.querySelector<HTMLElement>('button') ?? closeBtn);
    },
    close: modal.close,
    destroy: modal.destroy,
  };
}
