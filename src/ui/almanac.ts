/**
 * Almanac: the stampbook's third tab. Left page: a moon wheel with the eight main phases and a tick per night of the
 * cycle, the twelve festivals placed on the night they fall on, the moon's hand at the current phase and the festival under way lit gold. Right page: the next festivals
 * with live countdowns. Pure DOM/SVG; `refresh()` (once a second while the tab is showing) only rewrites text and classes.
 */
import { DAY_REAL_S, LUNAR_DAYS } from '../world/clock.ts';
import { FESTIVALS, countdownText, nextFestivals, type Upcoming } from '../world/festival.ts';
import { moonName, moonPath } from '../stamps/moon.ts';
import { THEME_IDS, THEMES, type ThemeId } from '../world/themes.ts';
import { ICON_PATHS } from './map-icons.ts';
import { el } from './shell.ts';

const NS = 'http://www.w3.org/2000/svg';
export const svg = <K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  parent?: Element,
): SVGElementTagNameMap[K] => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
};
const f = (n: number): string => n.toFixed(2);

const ROWS = 5,
  MOON_R = 44,
  TICK_R = 66,
  ICON_R = 84,
  GLYPHS = 8;

export interface Almanac {
  /** The left (0) or right (1) page; call `refresh()` right after to fill the live parts. */
  page(side: 0 | 1): HTMLElement;
  /** Rewrites the live parts of the pages built so far (cheap; no allocation beyond the formatted strings). */
  refresh(): void;
}

/** `now()`: the game's world seconds (includes debug offsets). */
export function createAlmanac(now: () => number): Almanac {
  const marks = new Map<ThemeId, SVGGElement>();
  const phaseRing = new Map<number, SVGCircleElement>();
  const ticks: SVGLineElement[] = [];
  let hand: SVGLineElement | null = null,
    center: SVGTextElement | null = null,
    center2: SVGTextElement | null = null;
  let rows: { root: HTMLElement; when: HTMLElement; name: HTMLElement; sub: HTMLElement; icon: SVGPathElement }[] = [];

  function wheel(): HTMLElement {
    marks.clear();
    ticks.length = 0;
    phaseRing.clear();
    const box = el('div', 'al-wheel');
    const s = svg('svg', {
      viewBox: '-108 -108 216 216',
      class: 'al-svg',
      role: 'img',
      'aria-label': 'Moon wheel with the festival nights',
    });
    svg(
      'circle',
      {
        r: MOON_R + 18,
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 0.8,
        'stroke-dasharray': '1.5 3.5',
        opacity: 0.5,
      },
      s,
    );
    svg('circle', { r: 30, fill: 'none', stroke: 'currentColor', 'stroke-width': 0.6, opacity: 0.35 }, s);
    for (let n = 0; n < LUNAR_DAYS; n++) {
      const a = -Math.PI / 2 + (n / LUNAR_DAYS) * Math.PI * 2,
        main = n % (LUNAR_DAYS / 4) === 0 ? 3 : 0; // quarter nights get a longer tick
      const t = svg('line', {
        x1: f(Math.cos(a) * (TICK_R - main)),
        y1: f(Math.sin(a) * (TICK_R - main)),
        x2: f(Math.cos(a) * (TICK_R + 3)),
        y2: f(Math.sin(a) * (TICK_R + 3)),
        class: 'al-tick',
      });
      s.appendChild(t);
      ticks.push(t);
    }
    for (let p = 0; p < GLYPHS; p++) {
      const a = -Math.PI / 2 + (p / GLYPHS) * Math.PI * 2;
      const g = svg('g', { transform: `translate(${f(Math.cos(a) * MOON_R)} ${f(Math.sin(a) * MOON_R)})` }, s);
      phaseRing.set(p, svg('circle', { r: 13, class: 'al-halo', fill: 'none' }, g));
      svg('circle', { r: 8.5, fill: 'rgba(58,47,38,.16)', stroke: 'currentColor', 'stroke-width': 0.9 }, g);
      const lit = moonPath(p / GLYPHS, 0, 0, 8.5);
      if (lit) svg('path', { d: lit, fill: '#f5e7b8', stroke: 'currentColor', 'stroke-width': 0.6 }, g);
    }
    for (const t of THEME_IDS) {
      const a = -Math.PI / 2 + (FESTIVALS[t].night / LUNAR_DAYS) * Math.PI * 2;
      const m = svg(
        'g',
        { transform: `translate(${f(Math.cos(a) * ICON_R)} ${f(Math.sin(a) * ICON_R)})`, class: 'al-mark' },
        s,
      );
      svg('title', {}, m).textContent = `${FESTIVALS[t].name} (${THEMES[t].label})`;
      svg('circle', { r: 9.5, class: 'al-chip' }, m);
      svg(
        'path',
        {
          d: ICON_PATHS[t],
          transform: 'translate(-6.6 -6.6) scale(.55)',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': 2.2,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        },
        m,
      );
      marks.set(t, m);
    }
    hand = svg('line', { x1: 0, y1: 0, x2: 0, y2: -MOON_R + 12, class: 'al-hand' }, s);
    svg('circle', { r: 2.2, fill: 'currentColor' }, s);
    center = svg('text', { y: 17, class: 'al-c1', 'text-anchor': 'middle' }, s);
    center2 = svg('text', { y: 27, class: 'al-c2', 'text-anchor': 'middle' }, s);
    box.appendChild(s);
    return box;
  }

  function list(): HTMLElement {
    const box = el('div', 'al-list');
    box.append(el('h2', 'sb-title', 'Moon festivals'));
    box.append(
      el(
        'p',
        'sb-note',
        'Every town lights up on its own night of the moon, once a cycle. It begins at dusk for everyone at once.',
      ),
    );
    const ul = el('ul', 'al-rows');
    rows = [];
    for (let i = 0; i < ROWS; i++) {
      const li = el('li', 'al-row');
      const ico = svg('svg', { viewBox: '0 0 24 24', class: 'al-ico', 'aria-hidden': 'true' });
      const icon = svg(
        'path',
        {
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': 2,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        },
        ico,
      );
      const txt = el('div', 'al-txt');
      const name = el('span', 'al-name'),
        sub = el('span', 'al-sub'),
        when = el('span', 'al-when');
      txt.append(name, sub);
      li.append(ico, txt, when);
      ul.appendChild(li);
      rows.push({ root: li, when, name, sub, icon });
    }
    box.appendChild(ul);
    return box;
  }

  const up: Upcoming[] = [];
  function refresh(): void {
    const t = now();
    const moon = (((t / DAY_REAL_S / LUNAR_DAYS) % 1) + 1) % 1;
    const cur = nextFestivals(t, ROWS);
    up.length = 0;
    for (const u of cur) up.push(u);
    if (hand) hand.setAttribute('transform', `rotate(${f(moon * 360)})`);
    const cp = Math.round(moon * GLYPHS) % GLYPHS;
    for (const [p, ring] of phaseRing) ring.classList.toggle('on', p === cp);
    const tonight = Math.round(moon * LUNAR_DAYS) % LUNAR_DAYS;
    ticks.forEach((t, n) => t.classList.toggle('on', n === tonight));
    for (const [theme, m] of marks)
      m.classList.toggle(
        'live',
        up.some((u) => u.active && u.theme === theme),
      );
    if (center) center.textContent = moonName(moon);
    if (center2) center2.textContent = up[0]?.active ? 'a festival night' : '';
    rows.forEach((r, i) => {
      const u = up[i];
      r.root.hidden = !u;
      if (!u) return;
      r.root.classList.toggle('live', u.active);
      if (r.icon.dataset['t'] !== u.theme) {
        r.icon.dataset['t'] = u.theme;
        r.icon.setAttribute('d', ICON_PATHS[u.theme]);
        r.name.textContent = FESTIVALS[u.theme].name;
        r.sub.textContent = THEMES[u.theme].label.replace(/^an? /, '');
      }
      r.when.textContent = u.active ? 'tonight, now' : `in ${countdownText(u.in)}`;
    });
  }

  return {
    page(side) {
      const p = el('div', 'sb-sheet sb-blank al-page');
      if (side === 0) p.append(wheel());
      else p.append(list());
      refresh();
      return p;
    },
    refresh,
  };
}
