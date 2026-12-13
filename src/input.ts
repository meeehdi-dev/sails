// Keyboard / pointer -> axes, orbit, zoom, lamp toggle. Polled once per frame.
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
  /** Forget every held key (an overlay or camera mode took the keyboard). */
  reset(): void;
  /** Refresh throttle / steer from the held keys. Call once per frame. */
  poll(): void;
}

const MIN_PITCH = 0.05,
  MAX_PITCH = 1.3;
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
export const DEFAULT_PITCH = 0.3;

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
    reset: () => keys.clear(),
    poll: () => {
      const has = (a: string, b: string): number => (keys.has(a) || keys.has(b) ? 1 : 0);
      input.throttle = has('KeyW', 'ArrowUp') - has('KeyS', 'ArrowDown');
      input.steer = has('KeyA', 'ArrowLeft') - has('KeyD', 'ArrowRight');
    },
  };
  const keys = new Set<string>();
  const KEY = /^(Arrow|Key[WASD])/;
  addEventListener('keydown', (e) => {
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
