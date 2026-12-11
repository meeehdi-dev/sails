import { ColorManagement } from 'three';
import { createBoat as createBoatModel } from './boat/model.ts';
import { createBoat, stepBoat } from './boat/physics.ts';
import { createChaseCamera } from './camera.ts';
import { DEFAULT_PITCH, createInput } from './input.ts';
import { createOcean } from './ocean/ocean.ts';
import { packWake, pushWake, createWake } from './ocean/wake.ts';
import { waveHeight } from './ocean/waves.ts';
import { parseParams } from './params.ts';
import { createRenderer } from './render/renderer.ts';
import { createSky } from './sky/sky.ts';
import { createDebugUI } from './ui/debug.ts';
import { G } from './uniforms.ts';
import { createIslands } from './world/islands.ts';

// Colors are authored in display space and passed straight through (no sRGB conversion).
ColorManagement.enabled = false;

const container = document.getElementById('app');
if (!container) throw new Error('#app missing');

const params = parseParams(location.search);
const DAY_SECONDS = 240; // auto-cycle: a full day in 4 minutes
const STEP = 1 / 60, MAX_STEPS = 5;

const r = createRenderer(container);
const sky = createSky(r.scene);
const ocean = createOcean(r.scene, r.underRT);
createIslands(r.scene);
const model = createBoatModel(r.scene);
const boat = createBoat(params.x, params.z, params.yaw);
const wake = createWake();
const input = createInput(r.gl.domElement, params.pitch ?? DEFAULT_PITCH);
const cam = createChaseCamera(r.camera, params.yaw);
const clock = { hour: params.hour ?? 17.5, auto: params.hour === null };
const ui = createDebugUI(params.debug, clock, input);

let last = performance.now(), acc = 0, T = 0;
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  T += dt;
  if (clock.auto) clock.hour = (clock.hour + (dt * 24) / DAY_SECONDS) % 24;

  // input → fixed-step sim
  input.poll();
  acc += dt;
  for (let i = 0; i < MAX_STEPS && acc >= STEP; i++, acc -= STEP) stepBoat(boat, input, STEP, waveHeight);
  if (acc > STEP) acc = 0; // dropped frames: don't spiral

  G.uTime.value = T;
  pushWake(wake, boat.x, boat.z, boat.yaw, boat.speed, T);
  packWake(wake, T, ocean.wake);
  model.apply(boat);

  // environment
  sky.update(clock.hour);
  model.updateLamp(input.lampOn, T, sky.env.lampFade);
  ocean.follow(boat.x, boat.z);
  sky.clouds.position.set(boat.x * 0.92, 0, boat.z * 0.92);
  sky.clouds.rotation.y = T * 0.004;

  // camera
  cam.update(dt, T, boat, model.group.position.y, input);
  sky.dome.position.copy(r.camera.position);

  r.render(ocean.mesh);
  ui.update(dt, boat.speed);
}
r.gl.setAnimationLoop(frame);
