// The shared paper dialog behind the letters drawer and the bottle writer: open/close with focus return and a capture-phase key trap.
import { el } from '../ui/shell.ts';
import '../ui/letter.css';

export interface Modal {
  readonly isOpen: boolean;
  open(focus: () => HTMLElement): void;
  close(this: void): boolean;
  destroy(this: void): void;
}

/** `sheet` goes into a fresh full-screen `.lt` root. While open, Esc closes, Tab cycles `focusable`, other keys stay out of the game
 * (unless `skip` says a higher dialog owns the keys). */
export function createModal(
  sheet: HTMLElement,
  o: {
    under?: boolean;
    focusable: string;
    skip?: (this: void) => boolean;
    onChange?: (this: void, open: boolean) => void;
    canOpen?: () => boolean;
  },
): Modal {
  let isOpen = false,
    opener: HTMLElement | null = null;
  const root = el('div', o.under ? 'lt lt-under' : 'lt');
  root.hidden = true;
  sheet.tabIndex = -1;
  for (const [k, v] of [
    ['role', 'dialog'],
    ['aria-modal', 'true'],
  ] as const)
    sheet.setAttribute(k, v);
  root.append(sheet);
  // a tap on the backdrop closes; the canvas below never sees pointer events
  root.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.target === root) close();
  });
  document.body.append(root);

  function close(): boolean {
    if (!isOpen) return false;
    isOpen = false;
    root.classList.remove('on');
    root.hidden = true;
    o.onChange?.(false);
    opener?.focus({ preventScroll: true });
    return true;
  }
  const onKey = (e: KeyboardEvent): void => {
    if (!isOpen || o.skip?.() || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) close();
    } else if (e.code === 'Tab') {
      e.preventDefault();
      e.stopImmediatePropagation();
      const f = [...sheet.querySelectorAll<HTMLElement>(o.focusable)],
        i = f.indexOf(document.activeElement as HTMLElement);
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
    } else if (e.code !== 'Space' && e.code !== 'Enter' && !e.code.startsWith('Arrow')) e.stopImmediatePropagation();
  };
  addEventListener('keydown', onKey, true);

  return {
    get isOpen() {
      return isOpen;
    },
    open(focus) {
      if (isOpen || o.canOpen?.() === false) return;
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      isOpen = true;
      root.hidden = false;
      root.classList.remove('on');
      root.getBoundingClientRect(); // restart the fade
      root.classList.add('on');
      focus().focus({ preventScroll: true });
      o.onChange?.(true);
    },
    close,
    destroy() {
      removeEventListener('keydown', onKey, true);
      root.remove();
    },
  };
}
