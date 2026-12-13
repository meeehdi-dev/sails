/**
 * Plant focus: the cabin camera comes in on the sill pot (cabin.focusPlant), the rest is blurred by a masked backdrop, and a small
 * caption (species, stage) plus a Water button (only when watering is possible) sit under the plant. A click anywhere else, or Esc, closes it.
 * Esc, Tab, Enter and Space are owned (capture phase) while open; other keys pass through.
 */
import { LAST_STAGE, canWater, localDay } from '../plant/growth.ts';
import type { Garden } from '../plant/garden.ts';
import { speciesById } from '../plant/species.ts';
import { el } from './shell.ts';
import './plantfocus.css';

export interface PlantFocusOptions {
  garden: Garden;
  canOpen(): boolean;
  /** The view is coming in (true) or going out (false). */
  onToggle(open: boolean): void;
  /** What a hand watering does (sparkle, sound). */
  onWater?(): void;
}
export interface PlantFocus {
  readonly isOpen: boolean;
  open(): void;
  /** Returns true if it was open. */
  close(): boolean;
}

const STAGE_TEXT = ['Seed', 'Sprout', 'Leaves', 'Bud', 'In bloom', 'Gone to seed'];

export function createPlantFocus(o: PlantFocusOptions): PlantFocus {
  const g = o.garden;
  let isOpen = false,
    opener: HTMLElement | null = null;
  const root = el('div', 'pf');
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.tabIndex = -1;
  const stage = el('div', 'pf-stage'); // the plant's own area: clicks on it do not close
  const caption = el('p', 'pf-cap cb-tag on');
  const actions = el('div', 'pf-actions');
  const live = el('p', 'pf-live'); // "Watered", read once
  live.setAttribute('role', 'status');
  live.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)';
  root.append(stage, caption, actions, live);
  document.body.appendChild(root);
  root.addEventListener('pointerdown', (e) => e.stopPropagation()); // the canvas below must not see these
  root.addEventListener('click', (e) => {
    if (!(e.target instanceof Element && e.target.closest('.pf-stage, .pf-btn'))) close();
  });

  function render(): void {
    const p = g.pot,
      sp = speciesById(p.species);
    const name = sp ? sp.name : 'An empty pot',
      stageText = sp ? STAGE_TEXT[p.stage]! : 'Ready for a seed';
    caption.textContent = `${name} · ${stageText}`;
    root.setAttribute('aria-label', `${name}, ${stageText}`);
    actions.replaceChildren();
    // Gather first at the last stage, then Water when possible; with an empty pot, sow the first seed.
    const list: [string, () => void][] = [];
    const wet = !!sp && canWater(p, localDay(Date.now(), new Date().getTimezoneOffset()));
    if (sp && p.stage >= LAST_STAGE) list.push(['Gather seeds', () => void g.gather()]);
    if (wet)
      list.push([
        'Water',
        () => {
          if (g.waterByHand()) {
            o.onWater?.();
            live.textContent = 'Watered';
          }
        },
      ]);
    else if (sp && p.stage < LAST_STAGE) caption.textContent += ' · watered today';
    if (!sp) {
      const s = Object.entries(g.state.seeds).find(([, n]) => n > 0)?.[0];
      if (s) list.push([`Plant ${speciesById(s)?.name ?? 'a seed'}`, () => void g.sow(s)]);
    }
    for (const [label, run] of list) {
      const b = el('button', 'pf-btn', label);
      b.type = 'button';
      b.addEventListener('click', () => {
        run();
        render();
        (actions.querySelector<HTMLElement>('button') ?? root).focus({ preventScroll: true }); // root when nothing is left to do
      });
      actions.appendChild(b);
    }
  }

  function open(): void {
    if (isOpen || !o.canOpen()) return;
    isOpen = true;
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    render();
    root.hidden = false;
    root.classList.remove('on');
    root.getBoundingClientRect(); // restart the fade
    root.classList.add('on');
    o.onToggle(true);
    (actions.querySelector<HTMLElement>('button') ?? root).focus({ preventScroll: true });
  }
  function close(): boolean {
    if (!isOpen) return false;
    isOpen = false;
    root.classList.remove('on');
    root.hidden = true;
    o.onToggle(false);
    opener?.focus({ preventScroll: true });
    return true;
  }

  addEventListener(
    'keydown',
    (e) => {
      if (!isOpen || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'Space' || e.code === 'Enter') {
        if (!(e.target instanceof HTMLButtonElement)) e.preventDefault(); // buttons activate themselves
        e.stopImmediatePropagation();
      } else if (e.code === 'Tab') {
        e.preventDefault(); // the Water button is the only stop
        e.stopImmediatePropagation();
        (actions.querySelector<HTMLElement>('button') ?? root).focus();
      } else if (e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) close();
      }
    },
    true,
  );

  return {
    get isOpen() {
      return isOpen;
    },
    open,
    close,
  };
}
