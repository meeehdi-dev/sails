/**
 * Catch card: a page from the field notebook for a fish that just came up. Built on the shared letter overlay
 * (focus trap, Esc, Tab). Keep adds it to the log; Release puts it back. Closing it any other way (Esc) keeps it:
 * there is no way to lose a fish by accident. The drawing is a placeholder generated from the species' shape
 * parameters; S15 swaps in the real ink drawing.
 */
import type { FishShape, Species } from '../fishing/species.ts';
import type { Letter } from './letter.ts';
import { el } from './shell.ts';

export interface CatchInfo {
  species: Species;
  cm: number;
  /** "Caught near Aoba at dusk, under a clear sky." */
  sentence: string;
  /** Small plain line under the card ("A new kind for your log."). */
  note: string;
}
export interface CatchCard {
  readonly isOpen: boolean;
  show(info: CatchInfo, decide: (keep: boolean) => void): void;
}

const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;
const f = (n: number): string => n.toFixed(1);
const INK = '#2a2118';

/** SVG markup of the fish facing right in a 220 x 120 box. Pure string building: no DOM until the caller parses it. */
export function fishSvg(s: FishShape, label: string): string {
  const cy = 52,
    h0 = 75 / s.aspect,
    h = Math.min(38, h0),
    L = h0 > 38 ? Math.min(150, h * 2 * s.aspect) : 150,
    nx = 125 + L / 2,
    tb = 125 - L / 2,
    at = (k: number): number => nx - k * L; // x at a fraction of the length from the nose
  const [back, belly, accent] = s.palette.map(hex) as [string, string, string];
  const body =
    `M${f(nx)} ${cy}C${f(at(0.06))} ${f(cy - h * 0.7)} ${f(at(0.3))} ${f(cy - h)} ${f(at(0.55))} ${f(cy - h * 0.85)}` +
    `C${f(at(0.8))} ${f(cy - h * 0.55)} ${f(tb + L * 0.05)} ${f(cy - h * 0.25)} ${f(tb)} ${f(cy - h * 0.18)}` +
    `V${f(cy + h * 0.18)}C${f(tb + L * 0.05)} ${f(cy + h * 0.3)} ${f(at(0.8))} ${f(cy + h * 0.6)} ${f(at(0.55))} ${f(cy + h * 0.9)}` +
    `C${f(at(0.3))} ${f(cy + h)} ${f(at(0.06))} ${f(cy + h * 0.7)} ${f(nx)} ${cy}Z`;
  const ts = Math.min(30, Math.max(9, h * 1.2)),
    w = s.tail === 'fan' ? 1.4 : 1,
    tail: Record<FishShape['tail'], string> = {
      fork: `M${f(tb)} ${f(cy - h * 0.18)}L${f(tb - 34)} ${f(cy - ts)}L${f(tb - 24)} ${cy}L${f(tb - 34)} ${f(cy + ts)}L${f(tb)} ${f(cy + h * 0.18)}Z`,
      lunate: `M${f(tb)} ${f(cy - h * 0.18)}Q${f(tb - 14)} ${f(cy - ts * 0.9)} ${f(tb - 36)} ${f(cy - ts * 1.1)}Q${f(tb - 22)} ${cy} ${f(tb - 36)} ${f(cy + ts * 1.1)}Q${f(tb - 14)} ${f(cy + ts * 0.9)} ${f(tb)} ${f(cy + h * 0.18)}Z`,
      round: `M${f(tb)} ${f(cy - h * 0.18)}C${f(tb - 12)} ${f(cy - ts * 1.1)} ${f(tb - 34)} ${f(cy - ts * 0.8)} ${f(tb - 34)} ${cy}C${f(tb - 34)} ${f(cy + ts * 0.8)} ${f(tb - 12)} ${f(cy + ts * 1.1)} ${f(tb)} ${f(cy + h * 0.18)}Z`,
      fan: `M${f(tb)} ${f(cy - h * 0.18)}C${f(tb - 14)} ${f(cy - ts * 1.1 * w)} ${f(tb - 38)} ${f(cy - ts * 0.9 * w)} ${f(tb - 38)} ${cy}C${f(tb - 38)} ${f(cy + ts * 0.9 * w)} ${f(tb - 14)} ${f(cy + ts * 1.1 * w)} ${f(tb)} ${f(cy + h * 0.18)}Z`,
      whip: `M${f(tb)} ${f(cy - h * 0.18)}L${f(tb - 30)} ${cy}L${f(tb)} ${f(cy + h * 0.18)}Z`,
    };
  const hump = (x0: number, x1: number, up: number): string =>
    `M${f(x0)} ${f(cy - h * 0.7)}Q${f((x0 + x1) / 2)} ${f(cy - h - up)} ${f(x1)} ${f(cy - h * 0.62)}Z`;
  const dorsal: Record<FishShape['dorsal'], string> = {
    none: '',
    single: hump(at(0.5), at(0.78), h * 0.5 + 5),
    double: hump(at(0.38), at(0.55), h * 0.35 + 4) + hump(at(0.62), at(0.8), h * 0.3 + 4),
    long: hump(at(0.3), at(0.9), h * 0.22 + 3),
    sail: hump(at(0.3), at(0.8), h * 0.95 + 10),
  };
  const p = s.pectoral,
    fin = `M${f(at(0.28))} ${f(cy + h * 0.15)}Q${f(at(0.28) - 12 * p - 4)} ${f(cy + h * 0.2 + 14 * p)} ${f(at(0.28) - 24 * p - 8)} ${f(cy + h * 0.42 + 8 * p)}Q${f(at(0.28) - 8)} ${f(cy + h * 0.45)} ${f(at(0.28))} ${f(cy + h * 0.15)}Z`;
  let mark = '';
  const dots = (n: number, r: number, jig: number): string => {
    let o = '';
    for (let i = 0; i < n; i++) {
      const u = (i * 0.618034) % 1,
        v = (i * 0.414214 + 0.13) % 1;
      o += `<circle cx="${f(tb + L * (0.12 + u * 0.7))}" cy="${f(cy - h * 0.7 + v * h * 1.2 * jig)}" r="${f(r * (0.6 + ((i * 7) % 5) / 8))}"/>`;
    }
    return o;
  };
  if (s.pattern === 'stripes')
    for (let i = 0; i < 6; i++)
      mark += `<path d="M${f(at(0.2 + i * 0.1))} ${f(cy - h)}l-8 ${f(h * 2)}" stroke-width="3.2"/>`;
  else if (s.pattern === 'bands')
    for (let i = 0; i < 3; i++)
      mark += `<rect x="${f(at(0.28 + i * 0.2))}" y="${f(cy - h)}" width="9" height="${f(h * 2)}" stroke="none"/>`;
  else if (s.pattern === 'spots') mark = `<g stroke="none">${dots(9, 3.4, 1)}</g>`;
  else if (s.pattern === 'speckle') mark = `<g stroke="none">${dots(26, 1.3, 1)}</g>`;
  else if (s.pattern === 'scales')
    for (let r = 0; r < 4; r++)
      for (let c = 0; c < 8; c++)
        mark += `<path d="M${f(at(0.16 + c * 0.095) + 4)} ${f(cy - h * 0.6 + r * h * 0.34)}q-4 5 0 9" stroke-width="1"/>`;
  const x0 = tb - 36,
    glow = s.glow > 0 ? ` style="filter:drop-shadow(0 0 ${f(2 + s.glow * 9)}px ${accent})"` : '';
  const eyeR = Math.min(5, Math.max(2.3, h * 0.17));
  return (
    `<svg viewBox="0 0 220 124" role="img" aria-label="${label}" xmlns="http://www.w3.org/2000/svg">` +
    `<defs><linearGradient id="cc-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0.1" stop-color="${back}"/><stop offset="0.62" stop-color="${back}"/><stop offset="0.7" stop-color="${belly}"/></linearGradient>` +
    `<clipPath id="cc-c"><path d="${body}"/></clipPath></defs>` +
    `<g${glow} stroke="${INK}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">` +
    `<path d="${dorsal[s.dorsal]}" fill="${accent}"/><path d="${tail[s.tail]}" fill="${accent}"/>` +
    `<path d="${body}" fill="url(#cc-g)"/>` +
    `<g clip-path="url(#cc-c)" fill="${accent}" stroke="${accent}" fill-opacity=".5" stroke-opacity=".55">${mark}</g>` +
    `<path d="${fin}" fill="${accent}"/>` +
    `<path d="M${f(at(0.2))} ${f(cy - h * 0.55)}Q${f(at(0.15))} ${cy} ${f(at(0.2))} ${f(cy + h * 0.6)}" fill="none" stroke-width="1.4"/>` +
    `<circle cx="${f(at(0.08))}" cy="${f(cy - h * 0.18)}" r="${f(eyeR)}" fill="#fbf7ea" stroke-width="1.4"/><circle cx="${f(at(0.08) + 0.6)}" cy="${f(cy - h * 0.18)}" r="${f(eyeR * 0.5)}" fill="${INK}" stroke="none"/>` +
    `</g>` +
    // a pencilled measuring line under the fish: the size on the card is what this spans
    `<g stroke="#8a7452" stroke-width="1" fill="none" stroke-linecap="round"><path d="M${f(x0)} 112H${f(nx)}M${f(x0)} 107v10M${f(nx)} 107v10"/></g>` +
    `</svg>`
  );
}

export function createCatchCard(letter: Letter): CatchCard {
  let open = false;
  function show(info: CatchInfo, decide: (keep: boolean) => void): void {
    open = true;
    let decided = false;
    const choose = (keep: boolean): void => {
      if (decided) return;
      decided = true;
      open = false;
      decide(keep);
    };
    const art = el('div', 'lt-art');
    art.innerHTML = fishSvg(info.species.shape, `${info.species.name}, ${info.cm} centimetres`);
    letter.show(
      {
        title: info.species.name,
        art,
        lines: [`${info.cm} cm`, info.sentence],
        note: info.note,
        closeLabel: null,
        actions: [
          { label: 'Keep', primary: true, run: () => choose(true) },
          { label: 'Release', run: () => choose(false) },
        ],
      },
      // Esc or a click outside closes without an action: keep it. (The action's run comes right after this callback.)
      () => queueMicrotask(() => choose(true)),
    );
  }
  return {
    get isOpen() {
      return open;
    },
    show,
  };
}
