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
  /** Set true on an anchor tap (Space, LB, the on-screen ⚓ button); the consumer resets it to false. */
  anchorTap: boolean;
  /** When false (menus, pause) keys are ignored. */
  enabled: boolean;
  /** When false, drag-orbit and zoom are ignored. */
  cameraEnabled: boolean;
  /** True while an overlay (map) hides the on-screen stick: poll releases a held stick. */
  stickBlocked: boolean;
  /** Pointer travel (px) of the current/last press: lets a plain click be told apart from a drag. */
  dragDist: number;
  /** Which device was touched last: hints show its glyphs. */
  device: 'keyboard' | 'pad';
  /** Called when `device` changes. */
  onDevice?: (d: 'keyboard' | 'pad') => void;
  /** Forget every held key (an overlay or camera mode took the keyboard). */
  reset(): void;
  /** Refresh throttle / steer from keys, pad and the on-screen stick. Call once per frame, before the sim. */
  poll(boatYaw: number, boatThrottle: number, camHeading: number): void;
}

import './ui/joystick.css';
import { DEAD, dead, stickHeading, stickVector, steerToward, throttleToward, type StickVec } from './stick.ts';

export const MIN_PITCH = -0.6,
  MAX_PITCH = 1.3;
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
export const DEFAULT_PITCH = 0.3;

const TRIGGER_DEAD = 0.06,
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
    anchorTap: false,
    enabled: true,
    stickBlocked: false,
    cameraEnabled: true,
    dragDist: 0,
    device: 'keyboard',
    reset: () => keys.clear(),
    poll: (boatYaw, boatThrottle, camHeading) => {
      const has = (a: string, b: string): number => (keys.has(a) || keys.has(b) ? 1 : 0);
      input.throttle = has('KeyW', 'ArrowUp') - has('KeyS', 'ArrowDown');
      input.steer = has('KeyA', 'ArrowLeft') - has('KeyD', 'ArrowRight');
      if (pads > 0) pollPad();
      if (!input.enabled) {
        if (!joy.classList.contains('off')) {
          joy.classList.add('off');
          anchorBtn.classList.add('off');
        }
        releaseStick();
        return;
      }
      joy.classList.remove('off');
      anchorBtn.classList.remove('off');
      if (stickActive && input.stickBlocked) releaseStick(); // hidden mid-press (map open): capture can end without events
      if (stickActive && input.throttle === 0 && input.steer === 0) {
        if (latchPending) {
          latchedView = camHeading + input.orbitYaw;
          latchPending = false;
        }
        if (st.mag === 0) return;
        input.steer = steerToward(stickHeading(st.x, st.y, latchedView), boatYaw);
        input.throttle = throttleToward(st.mag, boatThrottle);
      }
    },
  };
  // on-screen heading stick: the target heading is latched at the first poll after a press (the camera chases the boat)
  const joy = document.createElement('div'),
    knob = document.createElement('div'),
    st: StickVec = { x: 0, y: 0, mag: 0 };
  joy.className = 'js';
  knob.className = 'js-knob';
  joy.appendChild(knob);
  document.body.appendChild(joy);
  // touch-only anchor button beside the stick; its own element, so it never starts the stick or a camera drag
  const anchorBtn = document.createElement('button');
  anchorBtn.className = 'js-anchor';
  anchorBtn.type = 'button';
  anchorBtn.textContent = '⚓';
  anchorBtn.setAttribute('aria-label', 'Drop or raise the anchor');
  anchorBtn.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (input.enabled) input.anchorTap = true;
  });
  // keyboard activation (Enter/Space) arrives as a click with detail 0; real taps already fired on pointerdown
  anchorBtn.addEventListener('click', (e) => {
    if (e.detail === 0 && input.enabled) input.anchorTap = true;
  });
  document.body.appendChild(anchorBtn);
  let stickId = -1,
    stickActive = false,
    latchPending = false,
    latchedView = 0,
    cx = 0,
    cy = 0,
    radius = 1;
  const releaseStick = (): void => {
    if (!stickActive) return;
    stickActive = false;
    stickId = -1;
    st.x = st.y = st.mag = 0;
    knob.style.transform = '';
  };
  joy.addEventListener('pointerdown', (e) => {
    if (!input.enabled || stickActive) return;
    e.stopPropagation();
    e.preventDefault();
    joy.setPointerCapture(e.pointerId);
    const r = joy.getBoundingClientRect();
    cx = r.left + r.width / 2;
    cy = r.top + r.height / 2;
    radius = r.width / 2;
    stickId = e.pointerId;
    stickActive = true;
    latchPending = true;
    moveStick(e);
  });
  const moveStick = (e: PointerEvent): void => {
    const dx = e.clientX - cx,
      dy = e.clientY - cy,
      h = Math.hypot(dx, dy),
      k = h > radius ? radius / h : 1;
    stickVector(dx, dy, radius, st);
    knob.style.transform = `translate(${dx * k}px,${dy * k}px)`;
  };
  joy.addEventListener('pointermove', (e) => {
    if (stickActive && e.pointerId === stickId) moveStick(e);
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'])
    joy.addEventListener(ev, (e) => {
      if ((e as PointerEvent).pointerId === stickId) releaseStick();
    });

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
      if (edge(BTN.LB)) input.anchorTap = true;
      if (edge(BTN.X)) input.lampOn = !input.lampOn;
      if (edge(BTN.A)) tap('KeyE');
      if (edge(BTN.RB)) tap('KeyF'); // the prompt's second button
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
    if (
      e.code === 'Space' &&
      !e.repeat &&
      !(e.target as Element | null)?.closest?.('button,input,textarea,select,[contenteditable]')
    ) {
      input.anchorTap = true;
      e.preventDefault();
    }
    if (KEY.test(e.code)) {
      (document.activeElement as HTMLElement | null)?.blur?.();
      keys.add(e.code);
      if (e.code.startsWith('Arrow')) e.preventDefault();
    }
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => {
    keys.clear();
    releaseStick();
  });

  addEventListener('pointerdown', () => setDevice('keyboard'), true);
  let orbitId = -1,
    lastX = 0,
    lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (orbitId !== -1) return;
    input.dragDist = 0;
    if (!input.cameraEnabled) return;
    input.dragging = true;
    orbitId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  const endOrbit = (e: PointerEvent): void => {
    if (e.pointerId !== orbitId) return;
    orbitId = -1;
    input.dragging = false;
    input.idle = 0;
  };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'])
    canvas.addEventListener(ev, (e) => endOrbit(e as PointerEvent));
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== orbitId) return;
    const dx = e.clientX - lastX,
      dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    if (!input.cameraEnabled || !input.dragging) return;
    input.dragDist += Math.abs(dx) + Math.abs(dy);
    input.orbitYaw -= dx * 0.006;
    input.orbitPitch = clamp(input.orbitPitch + dy * 0.005, MIN_PITCH, MAX_PITCH);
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
