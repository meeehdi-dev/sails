/**
 * Contextual interaction prompt: a small "E  Label" pill at the bottom centre (also a tap button).
 * One shared prompt for every dock interaction (docking, cairns, festivals).
 *
 *   const prompt = createPrompt({ enabled: () => playing && !overlayOpen, use: (id) => ... });
 *   prompt.show('cairn', 'Add a stone to the cairn');   // every frame is fine: nothing changes while id and label stay
 *   prompt.hide('cairn');                      // only hides if that id is the one showing
 *
 * Pressing E (or tapping) calls `use(id)` while the prompt is shown and `enabled()` is true. It never takes focus,
 * so steering keys keep working; the label is announced politely to screen readers when it appears.
 */
import { el } from './shell.ts';
import './prompt.css';

export interface PromptOptions {
  /** False while a menu or overlay is up: the key does nothing and the pill hides. */
  enabled(): boolean;
  use(id: string): void;
}
export interface Prompt {
  readonly id: string | null;
  show(id: string, label: string): void;
  hide(id?: string): void;
  /** Per frame: follows `enabled()` (hides under an overlay or menu, returns after). */
  update(): void;
  destroy(): void;
}

export function createPrompt(o: PromptOptions): Prompt {
  let id: string | null = null,
    label = '',
    visible = false;
  const root = el('div', 'pr');
  root.hidden = true;
  const live = el('p', 'pr-live'); // screen readers: the label, announced once per change
  live.setAttribute('role', 'status');
  live.setAttribute('aria-live', 'polite');
  const btn = el('button', 'pr-btn');
  btn.type = 'button';
  const key = el('kbd', 'pr-key');
  key.append(el('span', 'pr-kb', 'E'), el('span', 'pr-pad', 'A')); // CSS shows one, by body[data-device]
  key.setAttribute('aria-hidden', 'true');
  const text = el('span', 'pr-text');
  btn.append(key, text);
  root.appendChild(btn);
  btn.addEventListener('pointerdown', (e) => e.stopPropagation()); // the canvas must not see a tap on the pill
  btn.addEventListener('click', () => use());
  document.body.append(root, live); // the live region is never inside the hidden pill, so it is always announced

  function use(): void {
    if (id !== null && o.enabled()) o.use(id);
  }
  function paint(): void {
    const on = id !== null && o.enabled();
    if (on === visible) return;
    visible = on;
    root.hidden = !on;
    live.textContent = on ? `${label}. Press E.` : '';
    if (on) {
      root.classList.remove('on');
      root.getBoundingClientRect(); // restart the fade
      root.classList.add('on');
    }
  }
  const onKey = (e: KeyboardEvent): void => {
    if (e.code !== 'KeyE' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (id !== null && o.enabled()) {
      e.preventDefault();
      use();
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
        text.textContent = text_;
        btn.setAttribute('aria-label', `${text_} (E)`);
        if (visible) live.textContent = `${text_}. Press E.`;
      }
      paint();
    },
    hide(which) {
      if (id === null || (which !== undefined && which !== id)) return;
      id = null;
      label = '';
      live.textContent = '';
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
