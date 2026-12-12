// The open book frame (stampbook.css look) with page arrows, close button, focus trap and Esc/arrow keys, shared by the stampbook
// and the fish log. Content is the caller's: it fills `left`/`right` in `paint`; tabs, page-turn animation and extra keys layer on top.
import { el } from './shell.ts';
import './stampbook.css';

export interface BookShellOptions {
  /** Extra class on the root (re-themes the cover). */
  cls?: string;
  /** Dialog label. */
  label: string;
  spreads(): number;
  /** Fill the two pages for spread `i`. */
  paint(i: number, left: HTMLElement, right: HTMLElement): void;
  canOpen(): boolean;
  /** Sound for the default page turn. */
  onTurn?(): void;
  /** Replaces the default turn (arrows, keys): it should end in `setSpread`. */
  turn?(d: number): void;
  /** Keys that replace or add to Esc, arrows and Tab while open. */
  keys?: Record<string, (e: KeyboardEvent) => void>;
  onChange?(open: boolean): void;
}
export interface BookShell {
  readonly isOpen: boolean;
  /** Text under the book is the caller's (appended to `book`). */
  readonly book: HTMLElement;
  readonly live: HTMLElement;
  /** The two-page area, its pages and the arrow buttons. */
  readonly spreadEl: HTMLElement;
  readonly left: HTMLElement;
  readonly right: HTMLElement;
  readonly prev: HTMLButtonElement;
  readonly next: HTMLButtonElement;
  readonly spread: number;
  /** Sets the spread without painting. */
  setSpread(i: number): void;
  /** Opens at the spread `init()` returns (called first, so the caller can prepare its data). No-op when open or not allowed. */
  open(init: () => number): void;
  close(): boolean;
  repaint(): void;
  destroy(): void;
}

export function createBookShell(o: BookShellOptions): BookShell {
  const state = { open: false, spread: 0, opener: null as HTMLElement | null };
  const make = (tag: 'div' | 'button', cls: string, text?: string, label?: string): HTMLElement => {
    const e = el(tag, cls, text);
    if (label) e.setAttribute('aria-label', label);
    if (e instanceof HTMLButtonElement) e.type = 'button';
    return e;
  };
  const root = make('div', `sb ${o.cls ?? ''}`.trim()),
    book = make('div', 'sb-book', undefined, o.label),
    left = make('div', 'sb-page sb-left'),
    right = make('div', 'sb-page sb-right'),
    live = make('div', 'sb-live'),
    spreadEl = make('div', 'sb-spread');
  root.hidden = true;
  book.setAttribute('role', 'dialog');
  book.setAttribute('aria-modal', 'true');
  book.tabIndex = -1;
  live.setAttribute('aria-live', 'polite');
  spreadEl.append(left, right);
  const controls = [
    { b: make('button', 'sb-turn sb-prev', '‹', 'Previous page'), d: -1 },
    { b: make('button', 'sb-turn sb-next', '›', 'Next page'), d: 1 },
    { b: make('button', 'sb-close', 'close', `Close ${o.label.toLowerCase()}`), d: 0 },
  ];
  for (const { b, d } of controls) {
    b.addEventListener('click', () => (d ? turn(d) : close()));
    book.appendChild(b);
  }
  book.prepend(spreadEl);
  root.append(book, live);
  // a click on the backdrop closes; the canvas below must not see any of these
  root.onpointerdown = (e) => (e.stopPropagation(), e.target === root && close());
  document.body.append(root);

  function repaint(): void {
    o.paint(state.spread, left, right);
    (controls[0]!.b as HTMLButtonElement).disabled = state.spread <= 0;
    (controls[1]!.b as HTMLButtonElement).disabled = state.spread >= o.spreads() - 1;
  }
  function turn(d: number): void {
    if (o.turn) return o.turn(d);
    const to = state.spread + d;
    if (to < 0 || to >= o.spreads()) return;
    o.onTurn?.();
    state.spread = to;
    repaint();
  }
  function setOpen(on: boolean): void {
    state.open = on;
    root.hidden = !on;
    root.classList.remove('on');
    if (on) {
      root.getBoundingClientRect(); // restart the fade
      root.classList.add('on');
    }
    o.onChange?.(on);
  }
  function open(init: () => number): void {
    if (state.open || !o.canOpen()) return;
    state.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const at = init(); // first: it may build the pages that spreads() counts
    state.spread = Math.min(o.spreads() - 1, Math.max(0, at));
    repaint();
    setOpen(true);
    book.focus({ preventScroll: true });
  }
  function close(): boolean {
    const was = state.open;
    if (was) {
      setOpen(false);
      state.opener?.focus({ preventScroll: true });
    }
    return was;
  }
  const keys: Record<string, (e: KeyboardEvent) => void> = {
    Escape: (e) => {
      if (!e.repeat) close();
    },
    ArrowLeft: () => turn(-1),
    ArrowRight: () => turn(1),
    Tab: (e) => {
      const f = [...root.querySelectorAll<HTMLButtonElement>('button')].filter(
          (b) => !b.hidden && !b.disabled && b.tabIndex >= 0,
        ),
        i = f.indexOf(document.activeElement as HTMLButtonElement);
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
    },
    ...o.keys,
  };
  const onKey = (e: KeyboardEvent): void => {
    const run = keys[e.code];
    if (!state.open || !run || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    run(e);
  };
  addEventListener('keydown', onKey, true);
  return {
    get isOpen() {
      return state.open;
    },
    book,
    live,
    spreadEl,
    left,
    right,
    prev: controls[0]!.b as HTMLButtonElement,
    next: controls[1]!.b as HTMLButtonElement,
    get spread() {
      return state.spread;
    },
    setSpread(i) {
      state.spread = i;
    },
    open,
    close,
    repaint,
    destroy() {
      removeEventListener('keydown', onKey, true);
      root.remove();
    },
  };
}
