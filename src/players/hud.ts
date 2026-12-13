// Gesture HUD: three real buttons (horn, wave, lantern) shown while another boat is within HUD_R, plus the H and G keys
// (L double-tap is handled by the caller via `flash()`). Gestures share the server's budget.
import { GESTURE_BURST, GESTURE_PER_SEC, type GestureKind } from '../shared/protocol.ts';
import { el } from '../ui/shell.ts';
import './players.css';

const BUTTONS: readonly { kind: GestureKind; label: string; icon: string; key: string }[] = [
  { kind: 'horn', label: 'Sound the horn', icon: '📯', key: 'H' },
  { kind: 'wave', label: 'Wave', icon: '👋', key: 'G' },
  { kind: 'flash', label: 'Flash your lantern', icon: '🏮', key: 'LL' },
];

export interface GestureHud {
  /** Per frame: shown only while `near` and sailing. */
  update(show: boolean): void;
  destroy(): void;
}

export function createGestureHud(o: {
  /** False under menus and overlays: keys do nothing. */
  enabled(): boolean;
  use(kind: GestureKind): void;
  now(): number;
}): GestureHud {
  const root = el('div', 'pl-hud');
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Greet nearby boat');
  root.hidden = true;
  let shown = false,
    lampTap = -1e9,
    tokens = GESTURE_BURST,
    bucketAt = o.now();
  // the same bucket as the server's: a burst of GESTURE_BURST, then one every 1 / GESTURE_PER_SEC s
  const fire = (k: GestureKind): void => {
    if (!shown) return;
    const t = o.now();
    tokens = Math.min(GESTURE_BURST, tokens + ((t - bucketAt) / 1000) * GESTURE_PER_SEC);
    bucketAt = t;
    if (tokens < 1) return;
    tokens -= 1;
    o.use(k);
  };
  for (const b of BUTTONS) {
    const btn = el('button', '');
    btn.type = 'button';
    btn.setAttribute('aria-label', b.label);
    btn.append(b.icon, ' ');
    const k = el('kbd', '');
    k.textContent = b.key;
    btn.append(k);
    btn.addEventListener('click', (e) => {
      fire(b.kind);
      if (e.detail > 0) btn.blur(); // a mouse click: give the keys back to the game (a keyboard activation keeps focus)
    });
    root.append(btn);
  }
  document.body.append(root);

  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || !o.enabled()) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.code === 'KeyH') fire('horn');
    else if (e.code === 'KeyG') fire('wave');
    else if (e.code === 'KeyL') {
      // the lamp toggle itself is input.ts's; a quick second tap also flashes
      const t = o.now();
      if (t - lampTap < 350) fire('flash');
      lampTap = t;
    }
  };
  addEventListener('keydown', onKey);

  return {
    update(show) {
      if (show === shown) return;
      shown = show;
      root.hidden = false;
      root.classList.toggle('on', show);
      if (!show) setTimeout(() => (root.hidden = !shown), 400);
    },
    destroy() {
      removeEventListener('keydown', onKey);
      root.remove();
    },
  };
}
