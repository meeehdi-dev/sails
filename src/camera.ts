import { PerspectiveCamera, Vector3 } from 'three';
import { MAX_SPEED, type BoatState } from './boat/physics.ts';
import type { Input } from './input.ts';
import { DEFAULT_PITCH, MAX_PITCH, MIN_PITCH } from './input.ts';
import { SEABED_Y } from './ocean/ocean.ts';

export interface ChaseCamera {
  heading: number;
  /** Positions are LOCAL (world - origin): (ox, oz) is the origin used to convert the boat to local space. */
  update(dt: number, t: number, boat: BoatState, boatY: number, input: Input, ox: number, oz: number): void;
  /** The origin moved by (dx, dz): shift the smoothed state so nothing pops. */
  shift(dx: number, dz: number): void;
  /** Teleport: next update snaps to the boat. */
  snap(yaw: number): void;
}

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
const SLOW_MS = 3 / 1.94; // 3 kn in m/s (speed × 1.94 = kn, as in ui/debug.ts)
const target = new Vector3(),
  want = new Vector3(),
  tmp = new Vector3();

/** Heading starts at the boat yaw so screenshots are deterministic. */
export function createChaseCamera(camera: PerspectiveCamera, yaw: number): ChaseCamera {
  let init = false;
  let spd = 0; // eased 0..1 speed fraction
  const cam: ChaseCamera = {
    heading: yaw,
    shift(dx, dz) {
      target.x -= dx;
      target.z -= dz;
      camera.position.x -= dx;
      camera.position.z -= dz;
    },
    snap(yaw) {
      init = false;
      spd = 0;
      cam.heading = yaw;
    },
    update(dt, t, boat, boatY, input, ox, oz) {
      spd += (clamp(Math.abs(boat.speed) / MAX_SPEED, 0, 1) - spd) * (1 - Math.exp(-dt * 1.2));
      cam.heading += wrap(boat.yaw - cam.heading) * (1 - Math.exp(-dt * 1.4 * (1 - 0.5 * spd)));
      tmp.set(boat.x - ox, boatY + 1.4, boat.z - oz);
      if (!init) target.copy(tmp);
      else target.lerp(tmp, 1 - Math.exp(-dt * 3.5));
      // under 3 kn the view stays where the player left it; speeding up gives a fresh 3 s before it eases back
      if (Math.abs(boat.speed) < SLOW_MS) input.idle = 0;
      else if (!input.dragging && (input.idle += dt) > 3) {
        input.orbitYaw = wrap(input.orbitYaw) * Math.exp(-dt * 0.8); // shortest way back, not unwinding full turns
        input.orbitPitch += (DEFAULT_PITCH - input.orbitPitch) * (1 - Math.exp(-dt * 0.8));
      }
      input.orbitPitch = clamp(input.orbitPitch, MIN_PITCH, MAX_PITCH);
      const a = cam.heading + input.orbitYaw,
        cp = Math.cos(input.orbitPitch),
        d = input.camDist * (1 + 0.15 * spd);
      want.set(
        target.x + Math.sin(a) * cp * d + Math.sin(t * 0.4) * 0.25,
        target.y + Math.sin(input.orbitPitch) * d + Math.sin(t * 0.55) * 0.2,
        target.z + Math.cos(a) * cp * d,
      );
      if (!init) {
        camera.position.copy(want);
        init = true;
      } else camera.position.lerp(want, 1 - Math.exp(-dt * 6));
      camera.position.y = Math.max(camera.position.y, SEABED_Y + 1);
      camera.lookAt(target);
      camera.rotateZ(boat.roll * 0.3);
    },
  };
  return cam;
}
