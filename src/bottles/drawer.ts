/**
 * The letters drawer: every bottle found so far, newest first; pick one to read it again on the shared paper overlay.
 * Opened from the pause menu (temporary; the cabin's drawer replaces it). While open it owns Esc and Tab (capture phase).
 */
import { el } from '../ui/shell.ts';
import '../ui/letter.css';
import { bottleText } from './content.ts';
import type { Found } from './log.ts';

export interface DrawerOptions {
  getFound(): readonly Found[];
  /** Requests being carried, shown above the letters. */
  getActive(): readonly { title: string; meta: string }[];
  /** Show one letter again. While it is open the drawer stays put underneath. */
  read(f: Found): void;
  canOpen(): boolean;
  /** True while the letter overlay is up (it handles Esc first). */
  letterOpen(): boolean;
  onChange?(open: boolean): void;
}
export interface Drawer {
  readonly isOpen: boolean;
  open(): void;
  close(): boolean;
  destroy(): void;
}

const KIND_LABEL = { letter: 'Letter', hint: 'Hint', song: 'Song', light: 'Light' } as const;
const dateOf = (at: number): string =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function createDrawer(o: DrawerOptions): Drawer {
  let isOpen = false,
    opener: HTMLElement | null = null;
  const root = el('div', 'lt lt-under');
  root.hidden = true;
  const sheet = el('div', 'lt-sheet lt-drawer');
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-labelledby', 'lt-drawer-title');
  sheet.tabIndex = -1;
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
  closeBtn.type = 'button';
  closeBtn.addEventListener('click', () => close());
  actions.appendChild(closeBtn);
  sheet.append(title, active, list, empty, actions);
  root.appendChild(sheet);
  root.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.target === root) close();
  });
  document.body.appendChild(root);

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
        el('span', 'lt-row-meta', `${KIND_LABEL[f.bottle.kind]}, ${dateOf(f.at)}`),
      );
      b.addEventListener('click', () => o.read(f));
      li.appendChild(b);
      list.appendChild(li);
    }
    empty.hidden = list.childElementCount > 0 || carry.length > 0;
    list.hidden = list.childElementCount === 0;
  }

  function open(): void {
    if (isOpen || !o.canOpen()) return;
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    paint();
    isOpen = true;
    root.hidden = false;
    root.classList.remove('on');
    root.getBoundingClientRect();
    root.classList.add('on');
    (list.querySelector<HTMLElement>('button') ?? closeBtn).focus({ preventScroll: true });
    o.onChange?.(true);
  }
  function close(): boolean {
    if (!isOpen) return false;
    isOpen = false;
    root.classList.remove('on');
    root.hidden = true;
    opener?.focus({ preventScroll: true });
    o.onChange?.(false);
    return true;
  }

  const onKey = (e: KeyboardEvent): void => {
    if (!isOpen || o.letterOpen() || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) close();
    } else if (e.code === 'Tab') {
      e.preventDefault();
      e.stopImmediatePropagation();
      const f = [...sheet.querySelectorAll<HTMLElement>('button')],
        i = f.indexOf(document.activeElement as HTMLElement);
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
    } else if (e.code !== 'Space' && e.code !== 'Enter' && !e.code.startsWith('Arrow')) e.stopImmediatePropagation();
  };
  addEventListener('keydown', onKey, true);

  return {
    get isOpen() {
      return isOpen;
    },
    open,
    close,
    destroy() {
      removeEventListener('keydown', onKey, true);
      root.remove();
    },
  };
}
