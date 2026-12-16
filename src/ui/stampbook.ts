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
import { createAlmanac } from './almanac.ts';
import { createBookShell } from './bookshell.ts';
import { poemPage, type PoemEntry } from './poembook.ts';
import { el } from './shell.ts';
import { fitNames, stampLabel, stampSvg } from './stamp-art.ts';

export type StampSound = 'stamp' | 'page-turn';
export interface StampbookOptions {
  getStamps(): StampView[];
  /** World seconds now (the almanac's countdowns). */
  getWorldSec(): number;
  /** One entry per poem heard (the Poems tab). */
  getPoems(): PoemEntry[];
  play(sound: StampSound): void;
  /** False while loading, on the title and so on: B does nothing. */
  canOpen(): boolean;
  /** Called after open/close (main gates input on it). */
  onChange?(open: boolean): void;
}
export interface Stampbook {
  readonly isOpen: boolean;
  open(startPage?: number, tab?: Tab): void;
  /** Returns true if it was open. */
  close(): boolean;
  toggle(): void;
  markNew(key: string): void;
  /** Re-reads stamps and poems and repaints; no-op while closed. */
  refresh(): void;
  destroy(): void;
}

export type Tab = 'stamps' | 'almanac' | 'poems';
const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'stamps', label: 'Stamps' },
  { id: 'poems', label: 'Poems' },
  { id: 'almanac', label: 'Almanac' },
];
const TURN_MS = 760,
  THUNK_MS = 330,
  NEW_GAP_MS = 620,
  NEW_START_MS = 450;

const reduced = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createStampbook(o: StampbookOptions): Stampbook {
  const fresh = new Set<string>(); // earned but not yet shown being stamped
  let tab: Tab = 'stamps',
    pages: Page<StampView>[] = [],
    turning = false,
    poems: PoemEntry[] = [];
  let timers: ReturnType<typeof setTimeout>[] = [];
  const almanac = createAlmanac(() => o.getWorldSec());
  let tickId: ReturnType<typeof setInterval> | undefined;
  const stopTick = (): void => {
    clearInterval(tickId);
    tickId = undefined;
  };
  const later = (fn: () => void, ms: number): void => void timers.push(setTimeout(fn, ms));

  const shell = createBookShell({
    label: 'Stampbook',
    spreads: () => spreadCount(),
    canOpen: () => o.canOpen(),
    paint: (_i, l, r) => paint(l, r),
    turn: (d) => turn(d),
    keys: {
      KeyB: (e) => {
        if (!e.repeat) close();
      },
      ArrowLeft: () => tab !== 'almanac' && turn(-1),
      ArrowRight: () => tab !== 'almanac' && turn(1),
      ArrowUp: () => stepTab(-1),
      ArrowDown: () => stepTab(1),
    },
    onChange(open) {
      if (!open) {
        stopTick();
        clearTimers();
        turning = false;
      }
      o.onChange?.(open);
    },
  });
  const { book, spreadEl, live, prev, next } = shell;
  spreadEl.id = 'sb-panel';
  spreadEl.setAttribute('role', 'tabpanel');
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
  book.append(tabs);

  const spreadCount = (): number =>
    tab === 'stamps' ? Math.ceil(pages.length / 2) : tab === 'poems' ? Math.max(1, Math.ceil(poems.length / 2)) : 1;

  function buildPage(index: number): HTMLElement {
    const p = el('div', 'sb-sheet');
    if (tab === 'almanac') return almanac.page(index % 2 === 0 ? 0 : 1);
    if (tab === 'poems') return poemPage(poems, index);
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

  const repaint = (): void => shell.repaint();
  function paint(left: HTMLElement, right: HTMLElement): void {
    const spread = shell.spread;
    left.replaceChildren(buildPage(spread * 2));
    right.replaceChildren(buildPage(spread * 2 + 1));
    prev.hidden = next.hidden = !(tab !== 'almanac' && spreadCount() > 1);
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
        : tab === 'poems'
          ? `Poems: ${poems.length} heard`
          : 'Almanac: the moon wheel and the next festivals';
    stopTick();
    if (tab === 'almanac') tickId = setInterval(() => almanac.refresh(), 1000);
  }

  function clearTimers(): void {
    spreadEl.querySelectorAll('.sb-leaf').forEach((l) => l.remove());
    for (const t of timers) clearTimeout(t);
    timers = [];
  }

  function turn(d: number): void {
    const spread = shell.spread,
      to = spread + d;
    if (turning || to < 0 || to >= spreadCount()) return;
    o.play('page-turn');
    if (reduced()) {
      shell.setSpread(to);
      repaint();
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
    shell.setSpread(to);
    back.appendChild(buildPage(to * 2 + (fwd ? 0 : 1)));
    (fwd ? shell.right : shell.left).replaceChildren(buildPage(to * 2 + (fwd ? 1 : 0)));
    leaf.append(front, back);
    spreadEl.appendChild(leaf);
    fitNames(spreadEl);
    requestAnimationFrame(() => leaf.classList.add('go'));
    later(() => {
      leaf.remove();
      repaint();
      turning = false;
      landNew();
    }, TURN_MS);
  }

  function setTab(t: Tab): void {
    if (t === tab) return;
    clearTimers();
    turning = false;
    tab = t;
    shell.setSpread(0);
    if (t === 'poems') poems = o.getPoems();
    repaint();
    o.play('page-turn');
    if (t === 'stamps') landNew();
  }

  function stepTab(d: number): void {
    const t = TABS[(TABS.findIndex((x) => x.id === tab) + d + TABS.length) % TABS.length]!;
    setTab(t.id);
    tabBtns.get(t.id)?.focus();
  }

  function open(startPage?: number, startTab: Tab = 'stamps'): void {
    shell.open(() => {
      pages = layoutPages(o.getStamps());
      poems = o.getPoems();
      tab = startTab;
      turning = false;
      if (tab === 'poems') return Math.floor((startPage ?? 0) / 2);
      if (tab !== 'stamps') return 0;
      // Land on the page holding the newest stamp earned this session, else the first with room (the blank one ahead if full).
      const firstFresh = pages.findIndex((p) => p.some((s) => s && fresh.has(s.item.key)));
      const room = pages.findIndex((p) => p.some((s) => s === null));
      return Math.floor((startPage ?? (firstFresh >= 0 ? firstFresh : Math.max(0, room))) / 2);
    });
    if (shell.isOpen) landNew();
  }
  function refresh(): void {
    if (!shell.isOpen) return;
    pages = layoutPages(o.getStamps());
    poems = o.getPoems();
    shell.setSpread(Math.min(shell.spread, spreadCount() - 1));
    // A turn's final repaint picks up the fresh data; the almanac has its own ticker.
    if (turning || tab === 'almanac') return;
    clearTimers();
    repaint();
    landNew();
  }
  const close = (): boolean => shell.close();

  // B opens from anywhere (closing is a shell key, so it works while the book has focus)
  const onKey = (e: KeyboardEvent): void => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (
      e.code === 'KeyB' &&
      !e.repeat &&
      !typing &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !shell.isOpen &&
      o.canOpen()
    ) {
      e.preventDefault();
      open();
    }
  };
  addEventListener('keydown', onKey, true);

  return {
    get isOpen() {
      return shell.isOpen;
    },
    open,
    close,
    toggle: () => (shell.isOpen ? close() : o.canOpen() && open()),
    markNew: (key) => void fresh.add(key),
    refresh,
    destroy() {
      removeEventListener('keydown', onKey, true);
      stopTick();
      clearTimers();
      shell.destroy();
    },
  };
}
