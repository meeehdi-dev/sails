/**
 * The stampbook's Sky tab. Left page: the constellation being traced, as a star map (unfound stars are faint rings, found ones
 * shine, lines join found neighbours; its name stays a secret until it is whole). Right page: the finished ones, newest first,
 * each with its name and the date, marked "found by you". Pure DOM/SVG, built when the page is painted.
 */
import { constellation, type Constellation } from '../sky/constellations.ts';
import { completedAt, currentK, foundMask, type SkyLog } from '../sky/skylog.ts';
import { svg } from './almanac.ts';
import { el } from './shell.ts';

const DONE_PER_PAGE = 4;

/** One star map: ink-blue disc, found stars with a glow, lines between found neighbours, rings for the missing ones. */
function starMap(c: Constellation, mask: number, big: boolean, label: string): SVGElement {
  const s = svg('svg', {
    viewBox: '-1.35 -1.35 2.7 2.7',
    class: big ? 'sk-map sk-big' : 'sk-map',
    role: 'img',
    'aria-label': label,
  });
  const id = `sk-g-${c.k}-${big ? 'b' : 's'}`;
  const defs = svg('defs', {}, s);
  const g = svg('radialGradient', { id }, defs);
  svg('stop', { offset: '0', 'stop-color': '#fff6d8' }, g);
  svg('stop', { offset: '0.35', 'stop-color': '#ffd58a', 'stop-opacity': '0.55' }, g);
  svg('stop', { offset: '1', 'stop-color': '#ffd58a', 'stop-opacity': '0' }, g);
  svg('circle', { r: 1.3, class: 'sk-disc' }, s);
  svg('circle', { r: 1.3, class: 'sk-rim' }, s);
  for (const [a, b] of c.lines) {
    if (!((mask >> a) & (mask >> b) & 1)) continue;
    const p = c.stars[a]!,
      q = c.stars[b]!;
    svg('line', { x1: p.mx, y1: -p.my, x2: q.mx, y2: -q.my, class: 'sk-line' }, s);
  }
  c.stars.forEach((st, i) => {
    const on = (mask >> i) & 1;
    if (!on) return void svg('circle', { cx: st.mx, cy: -st.my, r: 0.035, class: 'sk-ring' }, s);
    svg('circle', { cx: st.mx, cy: -st.my, r: 0.2 * st.size, fill: `url(#${id})` }, s);
    svg('circle', { cx: st.mx, cy: -st.my, r: 0.05 * st.size, class: 'sk-star' }, s);
  });
  return s;
}

/** Who found a finished constellation: the server's count of your stars when it has one, else the local finds. */
function byLine(log: SkyLog, k: number, n: number): string {
  const mine = log.done.find((d) => d.k === k)?.mine ?? log.finds.filter((f) => f.k === k && f.by === undefined).length;
  return mine >= n ? 'found by you' : mine === 0 ? 'found by other sailors' : `you found ${mine} of ${n}`;
}

const dateOf = (at: number): string =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** How many spreads the Sky tab has: the right page lists the finished ones, four at a time. */
export const skySpreads = (log: SkyLog, seed: number): number =>
  Math.max(1, Math.ceil(currentK(log, seed) / DONE_PER_PAGE));

export function skyPage(side: 0 | 1, spread: number, log: SkyLog, seed: number): HTMLElement {
  const p = el('div', 'sb-sheet sk');
  const k = currentK(log, seed);
  if (side === 0) {
    const c = constellation(k, seed),
      mask = foundMask(log, k, seed),
      n = c.stars.length,
      have = c.stars.reduce((a, _, i) => a + ((mask >> i) & 1), 0),
      mine = log.finds.filter((f) => f.k === k && f.by === undefined).length;
    p.append(el('h2', 'sb-title', 'The night sky'));
    p.append(starMap(c, mask, true, `Constellation being traced: ${have} of ${n} stars found`));
    p.append(
      el('p', 'sk-name', have === 0 ? 'Unnamed, waiting' : 'Taking shape…'),
      el(
        'p',
        'sb-note sk-count',
        have === 0
          ? 'When a star twinkles, raise the telescope (T).'
          : mine === have
            ? `${have} of ${n} stars found by you`
            : `${have} of ${n} stars found · ${mine} by you, ${have - mine} by other sailors`,
      ),
    );
    return p;
  }
  const done: { c: Constellation; at: number }[] = [];
  for (let i = k - 1 - spread * DONE_PER_PAGE; i >= 0 && done.length < DONE_PER_PAGE; i--) {
    const at = completedAt(log, i, seed);
    if (at !== null) done.push({ c: constellation(i, seed), at });
  }
  p.classList.add('sk-right');
  if (done.length === 0) {
    p.classList.add('sb-blank');
    p.append(
      el('p', 'sb-note', 'Finished constellations are drawn here, with the date you found them.'),
      el('div', 'sb-ghost'),
    );
    return p;
  }
  const grid = el('div', 'sk-grid');
  for (const d of done) {
    const fig = el('figure', 'sk-fig');
    fig.append(
      starMap(d.c, 2 ** d.c.stars.length - 1, false, d.c.name),
      el('figcaption', 'sk-cap', d.c.name),
      el('span', 'sk-by', `${byLine(log, d.c.k, d.c.stars.length)} · ${dateOf(d.at)}`),
    );
    grid.appendChild(fig);
  }
  p.appendChild(grid);
  return p;
}
