// Rain: instanced streaks in a box that wraps around the camera. The vertex shader does all the motion (no per-frame CPU work
// beyond a few uniforms). The pool size comes from quality; the weather picks how much of it is drawn. Also drives the weather
// uniforms (uRain / uWet / uFlash) the water, toon and sky shaders read.
import {
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  BufferAttribute,
  Mesh,
  ShaderMaterial,
  Vector2,
  Vector3,
  type Camera,
  type Scene,
} from 'three';
import type { Quality } from '../settings.ts';
import { G } from '../uniforms.ts';
import { hash3 } from '../world/rng.ts';
import type { Wind } from '../world/wind.ts';
import { parseParams } from '../params.ts';
import { flashAt, makeFlash, pin } from './flash.ts';
import { smoothstep } from './time.ts';
import type { Weather } from './weather.ts';

const POOL: Record<Quality, number> = { low: 120, medium: 280, high: 480 };
const MAX = 720; // seed attribute size: drizzle draws 1.5x the pool
const DRIZZLE_POOL = 1.5;
const BOX = new Vector3(28, 16, 28); // m around the camera (see the fall speeds below for the uTime wrap)
// Fall speeds are constant (a time-varying speed would make streaks jump); FALL * 3600 s must be whole box heights (16 m)
// so the uTime wrap does not jump: 20 * 3600 / 16 = 4500, 8 * 3600 / 16 = 1800. Speeds are exaggerated for the screen (real rain is ~9 m/s).
const RAIN_FALL = 20;
const DRIZZLE_FALL = 8;
const WIND_MS = 3; // m/s of horizontal drift per unit of wind strength

const vert = (fall: number): string => /* glsl */ `
uniform float uTime, uLen, uW;
uniform vec3 uBox, uCam;
uniform vec2 uSlant, uDrift; // uSlant: wind velocity (m/s), uDrift: its integral, wrapped by the box
attribute vec3 aSeed;
varying float vA;
void main() {
  // fall + wrap inside the box around the camera (world-anchored, so the boat sweeps through the rain)
  vec3 p = aSeed * uBox;
  p.y -= uTime * ${fall.toFixed(1)};
  p.xz += uDrift;
  vec3 q = mod(p - uCam + uBox * 0.5, uBox) - uBox * 0.5;
  vec3 c = uCam + q;
  vec3 dir = normalize(vec3(uSlant.x, -${fall.toFixed(1)}, uSlant.y));
  vec3 view = c - cameraPosition;
  vec3 sx = cross(dir, view);
  vec3 side = dot(sx, sx) < 1e-6 ? vec3(1.0, 0.0, 0.0) : normalize(sx); // dir parallel to view: any horizontal axis
  float t = position.y;                       // 0..1 along the streak
  vec3 w = c + dir * (t - 0.5) * uLen + side * position.x * uW * (1.0 + 0.03 * length(view));
  // soft fade at the box edges so streaks never pop; thin toward the tail
  vec3 e = 1.0 - abs(q) / (uBox * 0.5);
  vA = smoothstep(0.0, 0.2, min(min(e.x, e.y), e.z)) * (0.35 + 0.65 * t) * (0.6 + 0.4 * aSeed.x) * smoothstep(2.0, 6.0, length(view)); // none right at the lens
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;
const FRAG = /* glsl */ `
uniform vec3 uFogColor, uColor;
uniform float uLevel, uFogDens, uAlpha;
varying float vA;
void main() {
  float a = vA * uLevel;
  if (a < 0.05) discard;
  float f = 1.0 - exp(-pow(uFogDens / gl_FragCoord.w, 2.0));
  gl_FragColor = vec4(mix(uColor, uFogColor, f), (step(0.3, a) * 0.5 + 0.3) * uAlpha * (1.0 - f));
}`;

export interface Rain {
  /** Call once per frame. `cam` is the LOCAL camera; sets G.uRain / uWet / uFlash / uBolt. */
  update(cam: Camera, weather: Weather, wind: Wind, worldSec: number, seed: number, dt: number): void;
  setQuality(q: Quality): void;
  dispose(): void;
}

export function createRain(scene: Scene): Rain {
  pin.on = typeof location !== 'undefined' && parseParams(location.search).strike; // ?debug&strike: audio follows via flashAt
  // quad: x in -1..1 across, y 0..1 along
  const quad = new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3);
  const seeds = new Float32Array(MAX * 3);
  for (let i = 0; i < seeds.length; i++) seeds[i] = hash3(i, 17, 0x5241494e) / 4294967296;
  const seedAttr = new InstancedBufferAttribute(seeds, 3); // shared by both meshes
  const cam = new Vector3(),
    slant = new Vector2(),
    drift = new Vector2();
  const layer = (fall: number, len: number, w: number, alpha: number) => {
    const geo = new InstancedBufferGeometry();
    geo.setAttribute('position', quad);
    geo.setIndex([0, 1, 2, 1, 3, 2]);
    geo.setAttribute('aSeed', seedAttr);
    const mat = new ShaderMaterial({
      uniforms: {
        uTime: G.uTime,
        uFogColor: G.uFogColor,
        uFogDens: G.uFogDens,
        uColor: { value: new Vector3(0.82, 0.88, 0.96) },
        uLevel: { value: 0 },
        uAlpha: { value: alpha },
        uBox: { value: BOX },
        uCam: { value: cam },
        uSlant: { value: slant },
        uDrift: { value: drift },
        uLen: { value: len },
        uW: { value: w },
      },
      vertexShader: vert(fall),
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      side: DoubleSide, // the billboard's winding flips with the view
    });
    const mesh = new Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
    return { geo, mat, mesh };
  };
  const rainL = layer(RAIN_FALL, 1.1, 0.006, 0.6),
    drizL = layer(DRIZZLE_FALL, 0.35, 0.003, 0.6 * 0.6);
  const show = (l: ReturnType<typeof layer>, n: number, level: number): void => {
    l.mesh.visible = n > 0;
    l.geo.instanceCount = n;
    l.mat.uniforms['uLevel']!.value = level;
  };

  let pool: number = POOL.high;
  const fl = makeFlash();
  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let reduced = mq?.matches ?? false;
  const onMotion = (e: MediaQueryListEvent): void => {
    reduced = e.matches;
  };
  mq?.addEventListener('change', onMotion);

  return {
    setQuality(q) {
      pool = POOL[q];
    },
    update(camera, w, wind, worldSec, seed, dt) {
      const precip = Math.min(1, w.rain + 0.5 * w.drizzle);
      G.uRain.value = precip;
      G.uWet.value = w.wet;
      cam.copy(camera.position);
      slant.set(wind.x * wind.strength * WIND_MS, wind.z * wind.strength * WIND_MS);
      drift.x = (drift.x + slant.x * dt) % BOX.x;
      drift.y = (drift.y + slant.y * dt) % BOX.z;
      show(rainL, Math.floor(pool * Math.min(1, w.rain * 1.05)), 0.45 + 0.4 * w.rain);
      show(drizL, Math.floor(pool * DRIZZLE_POOL * Math.min(1, w.drizzle * 1.05)), 0.45 + 0.4 * w.drizzle);
      const bolt = G.uBolt.value;
      if (reduced || w.thunder <= 0.01) {
        G.uFlash.value = 0;
        bolt.set(0, 0, 0, 0);
      } else {
        flashAt(worldSec, seed, w.thunder, fl);
        G.uFlash.value = fl.glow;
        G.uFlashAz.value = fl.az;
        bolt.set(fl.bolt, fl.az, fl.dist > 0 ? Math.atan(1200 / fl.dist) : 0, fl.shape);
        // lightning lights the scene a little (sky.update ran earlier this frame and reset the ambient)
        if (fl.glow > 0)
          G.uAmbient.value.addScalar(Math.min(0.3, 0.3 * fl.glow * (1 - smoothstep(fl.dist, 600, 4000))));
      }
    },
    dispose() {
      mq?.removeEventListener('change', onMotion);
      for (const l of [rainL, drizL]) {
        scene.remove(l.mesh);
        l.geo.dispose();
        l.mat.dispose();
      }
    },
  };
}
