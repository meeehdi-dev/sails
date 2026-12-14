// Keyboard / pointer / gamepad -> axes, orbit, zoom, lamp toggle. Polled once per frame.
// Gamepad (standard mapping): left stick + triggers drive, right stick orbits, A interact (E) or press the focused control, B / Start Esc,
// X lamp, Y map (Tab), LB / RB / d-pad left-right turn pages and boats (or nudge a slider), d-pad up-down moves focus in menus (zoom while sailing).
// Menu keys are re-sent as synthetic key events, so every overlay's own key handling is reused; they are untrusted, hence ignored as 'keyboard' use.
export interface Input {
  /** W - S, -1..1 */
  throttle: number;
  /** A - D, -1..1 (+ = left) */
  steer: number;
  orbitYaw: number;
  orbitPitch: number;
  camDist: number;
  dragging: boolean;
  /** Seconds since the last drag ended / was active. */
  idle: number;
  lampOn: boolean;
  /** When false (menus, pause) keys are ignored. */
  enabled: boolean;
  /** When false, drag-orbit and zoom are ignored. */
  cameraEnabled: boolean;
  /** Pointer travel (px) of the current/last press: lets a plain click be told apart from a drag. */
  dragDist: number;
  /** Which device was touched last: hints show its glyphs. */
  device: 'keyboard' | 'pad';
  /** Called when `device` changes. */
  onDevice?: (d: 'keyboard' | 'pad') => void;
  /** Forget every held key (an overlay or camera mode took the keyboard). */
  reset(): void;
  /** Refresh throttle / steer from the held keys. Call once per frame. */
  poll(): void;
}

const MIN_PITCH = 0.05,
  MAX_PITCH = 1.3;
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
export const DEFAULT_PITCH = 0.3;

const DEAD = 0.18,
  TRIGGER_DEAD = 0.06,
  USE_MIN = 0.3,
  ORBIT_YAW = 2.6,
  ORBIT_PITCH = 1.6,
  ZOOM_RATE = 0.9;
const BTN = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  START: 9,
  UP: 12,
  DOWN: 13,
  LEFT: 14,
  RIGHT: 15,
} as const;
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]):not([type=text])';

/** Radial dead zone, rescaled so the output still reaches 0 and 1. */
const dead = (v: number, d: number): number => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));
const tap = (code: string, key = code): void =>
  void dispatchEvent(new KeyboardEvent('keydown', { code, key, bubbles: true, cancelable: true }));

/** Move focus through the visible controls of the open book / plant view, else the open shell layer; false when there is none. */
function moveFocus(d: number): boolean {
  const scope = document.querySelector('.pf.on, .sb.on') ?? document.querySelector('.sh-layer.on');
  if (!scope) return false;
  const list = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => e.offsetParent !== null);
  if (!list.length) return false;
  const i = list.indexOf(document.activeElement as HTMLElement);
  list[(i + d + list.length) % list.length]!.focus({ preventScroll: true });
  return true;
}
/** Left / right while a slider has focus: step it. */
function nudge(d: number): boolean {
  const a = document.activeElement;
  if (!(a instanceof HTMLInputElement) || a.type !== 'range') return false;
  a.value = String(Number(a.value) + d * (Number(a.step) || 1));
  a.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

export function createInput(canvas: HTMLElement, initialPitch: number): Input {
  const input: Input = {
    throttle: 0,
    steer: 0,
    orbitYaw: 0,
    orbitPitch: initialPitch,
    camDist: 11,
    dragging: false,
    idle: 0,
    lampOn: true,
    enabled: true,
    cameraEnabled: true,
    dragDist: 0,
    device: 'keyboard',
    reset: () => keys.clear(),
    poll: () => {
      const has = (a: string, b: string): number => (keys.has(a) || keys.has(b) ? 1 : 0);
      input.throttle = has('KeyW', 'ArrowUp') - has('KeyS', 'ArrowDown');
      input.steer = has('KeyA', 'ArrowLeft') - has('KeyD', 'ArrowRight');
      if (pads > 0) pollPad();
    },
  };
  const setDevice = (d: 'keyboard' | 'pad'): void => {
    if (input.device === d) return;
    input.device = d;
    input.onDevice?.(d);
  };
  let downBits = 0; // buttons pressed this frame (hoisted so `edge` is not rebuilt every frame)
  const edge = (n: number): boolean => (downBits & (1 << n)) !== 0;
  let pads = 0,
    lastMs = performance.now(),
    prev = 0; // bit per button: held last frame
  addEventListener('gamepadconnected', () => pads++);
  addEventListener('gamepaddisconnected', () => (pads = Math.max(0, pads - 1)));
  function pollPad(): void {
    const now = performance.now(),
      dt = Math.min((now - lastMs) / 1000, 0.05);
    lastMs = now;
    let pad: Gamepad | null = null;
    for (const g of navigator.getGamepads()) if (g?.connected && g.mapping === 'standard') pad = g;
    if (!pad) return;
    const b = pad.buttons,
      ax = pad.axes;
    let bits = 0;
    for (let i = 0; i < 17 && i < b.length; i++) if (b[i]!.pressed) bits |= 1 << i;
    const down = bits & ~prev;
    prev = bits;
    const lx = dead(ax[0] ?? 0, DEAD),
      ly = dead(ax[1] ?? 0, DEAD),
      rx = dead(ax[2] ?? 0, DEAD),
      ry = dead(ax[3] ?? 0, DEAD),
      trig = dead(b[BTN.RT]?.value ?? 0, TRIGGER_DEAD) - dead(b[BTN.LT]?.value ?? 0, TRIGGER_DEAD);
    // the glyph mode only follows deliberate input: a button press, or a stick / trigger pushed well past drift
    if (down !== 0 || Math.max(Math.abs(lx), Math.abs(ly), Math.abs(rx), Math.abs(ry), Math.abs(trig)) > USE_MIN)
      setDevice('pad');
    downBits = down;
    if (input.enabled) {
      if (input.throttle === 0) input.throttle = clamp(trig - ly, -1, 1);
      if (input.steer === 0) input.steer = -lx;
      if (edge(BTN.X)) input.lampOn = !input.lampOn;
      if (edge(BTN.A)) tap('KeyE');
      if (edge(BTN.Y)) tap('Tab', 'Tab');
      if (b[BTN.UP]?.pressed) input.camDist = clamp(input.camDist * (1 - ZOOM_RATE * dt), 5, 30);
      if (b[BTN.DOWN]?.pressed) input.camDist = clamp(input.camDist * (1 + ZOOM_RATE * dt), 5, 30);
    } else {
      const active = document.activeElement;
      if (edge(BTN.A)) {
        if (active instanceof HTMLButtonElement || (active instanceof HTMLInputElement && active.type !== 'range'))
          active.click();
        else tap('Enter');
      }
      if (edge(BTN.Y)) tap('Tab', 'Tab'); // closes the map
      if (edge(BTN.UP) && !moveFocus(-1)) tap('ArrowUp');
      if (edge(BTN.DOWN) && !moveFocus(1)) tap('ArrowDown');
      if ((edge(BTN.LEFT) || edge(BTN.LB)) && !nudge(-1)) tap('ArrowLeft');
      if ((edge(BTN.RIGHT) || edge(BTN.RB)) && !nudge(1)) tap('ArrowRight');
    }
    if (edge(BTN.B) || edge(BTN.START)) tap('Escape', 'Escape');
    if (input.cameraEnabled && !input.dragging && (rx !== 0 || ry !== 0)) {
      input.orbitYaw -= rx * ORBIT_YAW * dt;
      input.orbitPitch = clamp(input.orbitPitch + ry * ORBIT_PITCH * dt, MIN_PITCH, MAX_PITCH);
      input.idle = 0;
    }
  }
  const keys = new Set<string>();
  const KEY = /^(Arrow|Key[WASD])/;
  addEventListener('keydown', (e) => {
    if (e.isTrusted) setDevice('keyboard');
    if (!input.enabled) return;
    if (e.code === 'KeyL' && !e.repeat) input.lampOn = !input.lampOn;
    if (KEY.test(e.code)) {
      (document.activeElement as HTMLElement | null)?.blur?.();
      keys.add(e.code);
      if (e.code.startsWith('Arrow')) e.preventDefault();
    }
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());

  addEventListener('pointerdown', () => setDevice('keyboard'), true);
  canvas.addEventListener('pointerdown', (e) => {
    input.dragDist = 0;
    if (!input.cameraEnabled) return;
    input.dragging = true;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointerup', () => {
    input.dragging = false;
    input.idle = 0;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!input.cameraEnabled || !input.dragging) return;
    input.dragDist += Math.abs(e.movementX) + Math.abs(e.movementY);
    input.orbitYaw -= e.movementX * 0.006;
    input.orbitPitch = clamp(input.orbitPitch + e.movementY * 0.005, MIN_PITCH, MAX_PITCH);
    input.idle = 0;
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!input.cameraEnabled) return;
      input.camDist = clamp(input.camDist * (1 + e.deltaY * 0.001), 5, 30);
      e.preventDefault();
    },
    { passive: false },
  );

  return input;
}
