/**
 * Contextual interaction prompt: a small "E  Label" pill at the bottom centre (also a tap button).
 * One shared prompt for every dock interaction (docking, cairns, festivals).
 *
 *   const prompt = createPrompt({ enabled: () => playing && !overlayOpen, use: (id) => ... });
 *   prompt.show('cairn', 'Add a stone to the cairn');   // every frame is fine: nothing changes while id and label stay
 *   prompt.hide('cairn');                      // only hides if that id is the one showing
 *
 * A second button (`alt(label | null)`, key F / pad RB) sits beside it and calls `useAlt()`; it shows on its own too.
 * Pressing E (or tapping) calls `use(id)` while the prompt is shown and `enabled()` is true. It never takes focus,
 * so steering keys keep working; the label is announced politely to screen readers when it appears.
 */
import { el } from './shell.ts';
import './prompt.css';

export interface PromptOptions {
  /** False while a menu or overlay is up: the key does nothing and the pill hides. */
  enabled(): boolean;
  use(id: string): void;
  useAlt(): void;
}
export interface Prompt {
  readonly id: string | null;
  show(id: string, label: string): void;
  hide(id?: string): void;
  /** The second button (F / RB); null hides it. Cheap to call every frame. */
  alt(label: string | null): void;
  /** Per frame: follows `enabled()` (hides under an overlay or menu, returns after). */
  update(): void;
  destroy(): void;
}

export function createPrompt(o: PromptOptions): Prompt {
  let id: string | null = null,
    label = '',
    altLabel: string | null = null,
    visible = false;
  const root = el('div', 'pr');
  root.hidden = true;
  const live = el('p', 'pr-live'); // screen readers: the label, announced once per change
  live.setAttribute('role', 'status');
  live.setAttribute('aria-live', 'polite');
  const button = (kb: string, pad: string): { btn: HTMLButtonElement; text: HTMLElement } => {
    const btn = el('button', 'pr-btn');
    btn.type = 'button';
    btn.hidden = true;
    const key = el('kbd', 'pr-key');
    key.append(el('span', 'pr-kb', kb), el('span', 'pr-pad', pad)); // CSS shows one, by body[data-device]
    key.setAttribute('aria-hidden', 'true');
    const text = el('span', 'pr-text');
    btn.append(key, text);
    btn.addEventListener('pointerdown', (e) => e.stopPropagation()); // the canvas must not see a tap on the pill
    root.appendChild(btn);
    return { btn, text };
  };
  const main = button('E', 'A'),
    side = button('F', 'RB');
  main.btn.addEventListener('click', () => use());
  side.btn.addEventListener('click', () => useAlt());
  document.body.append(root, live); // the live region is never inside the hidden pill, so it is always announced

  const spoken = (): string =>
    [id !== null ? `${label}. Press E.` : '', altLabel !== null ? `${altLabel}. Press F.` : ''].join(' ').trim();
  function use(): void {
    if (id !== null && o.enabled()) o.use(id);
  }
  function useAlt(): void {
    if (altLabel !== null && o.enabled()) o.useAlt();
  }
  function paint(): void {
    const on = (id !== null || altLabel !== null) && o.enabled();
    if (on === visible) return;
    visible = on;
    root.hidden = !on;
    live.textContent = on ? spoken() : '';
    if (on) {
      root.classList.remove('on');
      root.getBoundingClientRect(); // restart the fade
      root.classList.add('on');
    }
  }
  const onKey = (e: KeyboardEvent): void => {
    if (
      (e.code !== 'KeyE' && e.code !== 'KeyF') ||
      e.repeat ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.defaultPrevented
    )
      return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if ((e.code === 'KeyE' ? id !== null : altLabel !== null) && o.enabled()) {
      e.preventDefault();
      if (e.code === 'KeyE') use();
      else useAlt();
    }
  };
  addEventListener('keydown', onKey);

  return {
    get id() {
      return id;
    },
    show(next, text_) {
      if (next !== id || text_ !== label) {
        id = next;
        label = text_;
        main.text.textContent = text_;
        main.btn.hidden = false;
        main.btn.setAttribute('aria-label', `${text_} (E)`);
        if (visible) live.textContent = spoken();
      }
      paint();
    },
    hide(which) {
      if (id === null || (which !== undefined && which !== id)) return;
      id = null;
      label = '';
      main.btn.hidden = true;
      live.textContent = visible ? spoken() : '';
      paint();
    },
    alt(next) {
      if (next !== altLabel) {
        altLabel = next;
        side.btn.hidden = next === null;
        if (next !== null) {
          side.text.textContent = next;
          side.btn.setAttribute('aria-label', `${next} (F)`);
        }
        if (visible) live.textContent = spoken();
      }
      paint();
    },
    update: paint,
    destroy() {
      removeEventListener('keydown', onKey);
      root.remove();
      live.remove();
    },
  };
}
