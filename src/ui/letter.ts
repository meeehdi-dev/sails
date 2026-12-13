/**
 * Letter overlay: a sheet of paper over the game. Shared by the plant panel and the catch card.
 *
 *   const letter = createLetter();
 *   letter.show({ title, lines, sign, note, actions: [{ label, primary, run }] }, onClosed);
 *
 * While open it owns Esc, Enter and Tab (capture phase), so the shell and the boat never see them. A modal dialog: focus moves in and returns on close.
 */
import { el } from './shell.ts';
import './stampbook.css'; // Caveat @font-face (shared with the stampbook)
import './letter.css';

export interface LetterAction {
  label: string;
  primary?: boolean;
  /** Called after the letter closes. */
  run: () => void;
}
export interface LetterContent {
  title: string;
  lines: readonly string[];
  /** Signature, bottom right. */
  sign?: string | null;
  /** A small plain-text line under the letter ("A new stamp for your book"). */
  note?: string | null;
  /** A picture between the title and the text (the catch card's fish). */
  art?: HTMLElement | null;
  /** Label of the always-present close button; null leaves it out (Esc still closes). Default "Close". */
  closeLabel?: string | null;
  actions?: readonly LetterAction[];
}
export interface Letter {
  readonly isOpen: boolean;
  show(content: LetterContent, onClose?: () => void): void;
  /** Returns true if it was open. */
  close(): boolean;
  destroy(): void;
}

export function createLetter(): Letter {
  let isOpen = false,
    opener: HTMLElement | null = null,
    onClose: (() => void) | undefined,
    after: (() => void) | null = null;
  const root = el('div', 'lt');
  root.hidden = true;
  const sheet = el('div', 'lt-sheet');
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.tabIndex = -1;
  root.appendChild(sheet);
  root.addEventListener('pointerdown', (e) => {
    e.stopPropagation(); // the canvas below must not see these
    if (e.target === root) close();
  });
  document.body.appendChild(root);

  const buttons = (): HTMLElement[] => [...sheet.querySelectorAll<HTMLElement>('button')];

  function show(c: LetterContent, closed?: () => void): void {
    if (isOpen) close();
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    onClose = closed;
    sheet.replaceChildren();
    const title = el('h2', 'lt-title', c.title);
    title.id = 'lt-title';
    sheet.setAttribute('aria-labelledby', 'lt-title');
    const body = el('div', 'lt-body');
    for (const l of c.lines) body.appendChild(el('p', undefined, l));
    sheet.appendChild(title);
    if (c.art) sheet.appendChild(c.art);
    sheet.appendChild(body);
    if (c.sign) sheet.appendChild(el('p', 'lt-sign', c.sign));
    if (c.note) {
      const n = el('p', 'lt-note', c.note);
      n.setAttribute('role', 'status');
      sheet.appendChild(n);
    }
    const actions = el('div', 'lt-actions');
    const list: readonly LetterAction[] = c.actions ?? [];
    const closer = c.closeLabel === undefined ? 'Close' : c.closeLabel;
    for (const a of closer === null ? list : [...list, { label: closer, run: () => {} }]) {
      const b = el('button', a.primary ? 'lt-btn main' : 'lt-btn', a.label);
      b.type = 'button';
      b.addEventListener('click', () => {
        after = a.run;
        close();
      });
      actions.appendChild(b);
    }
    sheet.appendChild(actions);
    isOpen = true;
    root.hidden = false;
    root.classList.remove('on');
    root.getBoundingClientRect(); // restart the fade
    root.classList.add('on');
    (buttons().find((b) => b.classList.contains('main')) ?? sheet).focus({ preventScroll: true });
  }

  function close(): boolean {
    if (!isOpen) return false;
    isOpen = false;
    root.classList.remove('on');
    root.hidden = true;
    opener?.focus({ preventScroll: true });
    const run = after,
      cb = onClose;
    after = null;
    onClose = undefined;
    cb?.();
    run?.();
    return true;
  }

  const onKey = (e: KeyboardEvent): void => {
    if (!isOpen || e.metaKey || e.ctrlKey || e.altKey) return;
    const eat = (): void => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    if (e.code === 'Escape') {
      eat();
      if (!e.repeat) close();
    } else if (e.code === 'Tab') {
      eat();
      const f = buttons(),
        i = f.indexOf(document.activeElement as HTMLElement);
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
    } else if (e.code === 'Space' || e.code === 'Enter') {
      // buttons handle their own activation; elsewhere keys must not reach the game
      if (!(e.target instanceof HTMLButtonElement)) eat();
    } else e.stopImmediatePropagation(); // movement keys stay with the letter
  };
  addEventListener('keydown', onKey, true);

  return {
    get isOpen() {
      return isOpen;
    },
    show,
    close,
    destroy() {
      removeEventListener('keydown', onKey, true);
      root.remove();
    },
  };
}
