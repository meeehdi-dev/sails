/**
 * Stampbook: a goshuin-chō style book of city and bonus stamps, opened over the game.
 *
 *   const book = createStampbook({ getStamps, play, canOpen, onChange });
 *   book.toggle();        // B, or the pause-menu button
 *   book.markNew(key);    // a stamp just earned: it thunks onto its page the next time the book opens
 *
 * While open it owns Esc, B, arrows and Tab (capture phase), so the shell and the boat never see them.
 */
import { layoutPages, type Page } from '../stamps/layout.ts';
import type { StampView } from '../stamps/stamps.ts';
import { el } from './shell.ts';
import { fitNames, stampLabel, stampSvg } from './stamp-art.ts';
import './stampbook.css';

export type StampSound = 'stamp' | 'page-turn';
export interface StampbookOptions {
  getStamps(): StampView[];
  play(sound: StampSound): void;
  /** False while loading, on the title and so on: B does nothing. */
  canOpen(): boolean;
  /** Called after open/close (main gates input on it). */
  onChange?(open: boolean): void;
}
export interface Stampbook {
  readonly isOpen: boolean;
  open(startPage?: number): void;
  /** Returns true if it was open. */
  close(): boolean;
  toggle(): void;
  markNew(key: string): void;
  destroy(): void;
}

type Tab = 'stamps' | 'sky' | 'almanac';
const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'stamps', label: 'Stamps' },
  { id: 'sky', label: 'Sky' },
  { id: 'almanac', label: 'Almanac' },
];
const PLACEHOLDER: Record<Exclude<Tab, 'stamps'>, [string, string]> = {
  sky: ['The night sky', 'Stars you find through the telescope will be drawn here, one by one.'],
  almanac: ['Almanac', 'The moon wheel and the festival calendar are still being written.'],
};
const TURN_MS = 760,
  THUNK_MS = 330,
  NEW_GAP_MS = 620,
  NEW_START_MS = 450;

const reduced = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createStampbook(o: StampbookOptions): Stampbook {
  const fresh = new Set<string>(); // earned but not yet shown being stamped
  let isOpen = false,
    tab: Tab = 'stamps',
    spread = 0,
    pages: Page<StampView>[] = [],
    opener: HTMLElement | null = null,
    turning = false;
  let timers: ReturnType<typeof setTimeout>[] = [];
  const later = (fn: () => void, ms: number): void => void timers.push(setTimeout(fn, ms));

  const root = el('div', 'sb');
  root.hidden = true;
  const book = el('div', 'sb-book');
  book.setAttribute('role', 'dialog');
  book.setAttribute('aria-modal', 'true');
  book.setAttribute('aria-label', 'Stampbook');
  book.tabIndex = -1;
  const spreadEl = el('div', 'sb-spread');
  spreadEl.id = 'sb-panel';
  spreadEl.setAttribute('role', 'tabpanel');
  const left = el('div', 'sb-page sb-left'),
    right = el('div', 'sb-page sb-right');
  spreadEl.append(left, right);
  const live = el('p', 'sb-live');
  live.setAttribute('aria-live', 'polite');
  const tabs = el('div', 'sb-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-orientation', 'vertical');
  const tabBtns = new Map<Tab, HTMLButtonElement>();
  for (const t of TABS) {
    const b = el('button', `sb-tab sb-tab-${t.id}`, t.label);
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.id = `sb-tab-${t.id}`;
    b.setAttribute('aria-controls', 'sb-panel');
    b.addEventListener('click', () => setTab(t.id));
    tabs.appendChild(b);
    tabBtns.set(t.id, b);
  }
  const prev = el('button', 'sb-turn sb-prev', '‹'),
    next = el('button', 'sb-turn sb-next', '›');
  for (const [b, label, d] of [
    [prev, 'Previous page', -1],
    [next, 'Next page', 1],
  ] as const) {
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => turn(d));
  }
  const closeBtn = el('button', 'sb-close', 'close');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close stampbook');
  closeBtn.addEventListener('click', () => close());
  book.append(spreadEl, prev, next, closeBtn);
  book.append(tabs);
  root.append(book, live);
  root.addEventListener('pointerdown', (e) => {
    e.stopPropagation(); // the canvas below must not see these (camera drag, "click to start")
    if (e.target === root) close();
  });
  document.body.appendChild(root);

  const spreadCount = (): number => (tab === 'stamps' ? Math.ceil(pages.length / 2) : 1);

  function buildPage(index: number): HTMLElement {
    const p = el('div', 'sb-sheet');
    if (tab !== 'stamps') {
      const [title, body] = PLACEHOLDER[tab as Exclude<Tab, 'stamps'>];
      const side = index % 2;
      p.classList.add('sb-blank');
      if (side === 0) {
        p.append(el('h2', 'sb-title', title), el('p', 'sb-note', body));
      } else p.appendChild(el('div', 'sb-ghost'));
      return p;
    }
    const page = pages[index];
    if (!page) return p;
    p.setAttribute('role', 'group');
    p.setAttribute('aria-label', `Page ${index + 1} of ${pages.length}`);
    const grid = el('div', 'sb-grid');
    for (const laid of page) {
      const slot = el('div', 'sb-slot');
      if (laid) {
        const s = laid.item;
        const stamp = el('div', 'sb-stamp');
        stamp.setAttribute('role', 'img');
        stamp.setAttribute('aria-label', stampLabel(s));
        stamp.style.setProperty('--dx', `${(laid.dx * 100).toFixed(1)}%`);
        stamp.style.setProperty('--dy', `${(laid.dy * 100).toFixed(1)}%`);
        stamp.style.setProperty('--rot', `${laid.rot.toFixed(2)}deg`);
        stamp.dataset.key = s.key;
        stamp.appendChild(stampSvg(s, laid));
        if (fresh.has(s.key)) stamp.classList.add('sb-pending'); // hidden until its turn to land
        slot.appendChild(stamp);
      } else slot.classList.add('sb-empty');
      grid.appendChild(slot);
    }
    p.append(grid, el('span', 'sb-folio', String(index + 1)));
    return p;
  }

  /** Thunk each pending stamp on the visible spread, one after another. */
  function landNew(): void {
    const pending = [...spreadEl.querySelectorAll<HTMLElement>('.sb-pending')];
    pending.forEach((node, i) => {
      const key = node.dataset.key ?? '';
      const go = (): void => {
        fresh.delete(key);
        node.classList.remove('sb-pending');
        if (reduced()) return;
        node.classList.add('sb-new');
        later(() => o.play('stamp'), THUNK_MS);
      };
      if (reduced()) go();
      else later(go, NEW_START_MS + i * NEW_GAP_MS);
    });
  }

  function paint(): void {
    left.replaceChildren(buildPage(spread * 2));
    right.replaceChildren(buildPage(spread * 2 + 1));
    const n = spreadCount();
    const multi = tab === 'stamps' && n > 1;
    prev.hidden = next.hidden = !multi;
    prev.disabled = spread <= 0;
    next.disabled = spread >= n - 1;
    for (const [id, b] of tabBtns) {
      b.setAttribute('aria-selected', String(id === tab));
      b.tabIndex = id === tab ? 0 : -1;
      b.classList.toggle('on', id === tab);
    }
    book.dataset.tab = tab;
    spreadEl.setAttribute('aria-labelledby', `sb-tab-${tab}`);
    fitNames(spreadEl);
    live.textContent =
      tab === 'stamps'
        ? `Pages ${spread * 2 + 1} and ${spread * 2 + 2} of ${pages.length}`
        : `${PLACEHOLDER[tab][0]} page`;
  }

  function clearTimers(): void {
    spreadEl.querySelectorAll('.sb-leaf').forEach((l) => l.remove());
    for (const t of timers) clearTimeout(t);
    timers = [];
  }

  function turn(d: number): void {
    const to = spread + d;
    if (turning || to < 0 || to >= spreadCount()) return;
    o.play('page-turn');
    if (reduced()) {
      spread = to;
      paint();
      landNew();
      return;
    }
    // A leaf hinged at the spine carries the old page over; the far page is swapped under it, the near one when it lands.
    turning = true;
    clearTimers();
    const fwd = d > 0;
    const leaf = el('div', `sb-leaf ${fwd ? 'sb-leaf-fwd' : 'sb-leaf-back'}`);
    const front = el('div', 'sb-page sb-leaf-face');
    const back = el('div', 'sb-page sb-leaf-face sb-leaf-back-face');
    const oldNear = buildPage(spread * 2 + (fwd ? 1 : 0));
    front.appendChild(oldNear);
    spread = to;
    back.appendChild(buildPage(spread * 2 + (fwd ? 0 : 1)));
    (fwd ? right : left).replaceChildren(buildPage(spread * 2 + (fwd ? 1 : 0)));
    leaf.append(front, back);
    spreadEl.appendChild(leaf);
    fitNames(spreadEl);
    requestAnimationFrame(() => leaf.classList.add('go'));
    later(() => {
      leaf.remove();
      paint();
      turning = false;
      landNew();
    }, TURN_MS);
  }

  function setTab(t: Tab): void {
    if (t === tab) return;
    clearTimers();
    turning = false;
    tab = t;
    spread = 0;
    paint();
    o.play('page-turn');
    if (t === 'stamps') landNew();
  }

  function open(startPage?: number): void {
    if (isOpen) return;
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pages = layoutPages(o.getStamps());
    tab = 'stamps';
    turning = false;
    // Land on the page holding the newest stamp earned this session, else the first with room (the blank one ahead if full).
    const firstFresh = pages.findIndex((p) => p.some((s) => s && fresh.has(s.item.key)));
    const room = pages.findIndex((p) => p.some((s) => s === null));
    const page = startPage ?? (firstFresh >= 0 ? firstFresh : Math.max(0, room));
    spread = Math.min(Math.floor(page / 2), spreadCount() - 1);
    isOpen = true;
    root.hidden = false;
    paint();
    root.classList.remove('on');
    root.getBoundingClientRect(); // restart the fade
    root.classList.add('on');
    book.focus({ preventScroll: true });
    o.onChange?.(true);
    landNew();
  }

  function close(): boolean {
    if (!isOpen) return false;
    isOpen = false;
    clearTimers();
    turning = false;
    root.classList.remove('on');
    root.hidden = true;
    opener?.focus({ preventScroll: true });
    o.onChange?.(false);
    return true;
  }

  const focusables = (): HTMLElement[] =>
    [...root.querySelectorAll<HTMLElement>('button')].filter(
      (b) => !b.hidden && !(b as HTMLButtonElement).disabled && b.tabIndex >= 0,
    );

  const onKey = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (!isOpen) {
      if (e.code === 'KeyB' && !e.repeat && !typing && o.canOpen()) {
        e.preventDefault();
        open();
      }
      return;
    }
    const eat = (): void => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    if (e.code === 'Escape' || e.code === 'KeyB') {
      eat();
      if (!e.repeat) close();
    } else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      eat();
      if (tab === 'stamps') turn(e.code === 'ArrowRight' ? 1 : -1);
    } else if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
      eat();
      const i = TABS.findIndex((t) => t.id === tab) + (e.code === 'ArrowDown' ? 1 : -1);
      const t = TABS[(i + TABS.length) % TABS.length]!;
      setTab(t.id);
      tabBtns.get(t.id)?.focus();
    } else if (e.code === 'Tab') {
      // Always ours: the map's Tab toggle must not fire, and focus never leaves the book.
      eat();
      const f = focusables(),
        i = f.indexOf(document.activeElement as HTMLElement);
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
    }
  };
  addEventListener('keydown', onKey, true);

  return {
    get isOpen() {
      return isOpen;
    },
    open,
    close,
    toggle: () => (isOpen ? close() : o.canOpen() && open()),
    markNew: (key) => void fresh.add(key),
    destroy() {
      removeEventListener('keydown', onKey, true);
      clearTimers();
      root.remove();
    },
  };
}
