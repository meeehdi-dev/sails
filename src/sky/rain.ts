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
import { flashAt, makeFlash } from './flash.ts';
import type { Weather } from './weather.ts';

const POOL: Record<Quality, number> = { low: 120, medium: 280, high: 480 };
const MAX = POOL.high;
const BOX = new Vector3(28, 16, 28); // m around the camera; 12 m/s * 3600 s is a whole number of box heights, so the uTime wrap doesn't jump
const FALL = 12; // m/s: brisk, readable streaks (a time-varying speed would make streaks jump). 12 m/s * 3600 s = whole box heights (16 m)

const VERT = /* glsl */ `
uniform float uTime, uLen, uW;
uniform vec3 uBox, uCam;
uniform vec2 uSlant;
attribute vec3 aSeed;
varying float vA;
void main() {
  // fall + wrap inside the box around the camera (world-anchored, so the boat sweeps through the rain)
  vec3 p = aSeed * uBox;
  p.y -= uTime * ${FALL.toFixed(1)};
  vec3 q = mod(p - uCam + uBox * 0.5, uBox) - uBox * 0.5;
  vec3 c = uCam + q;
  vec3 dir = normalize(vec3(uSlant.x, -1.0, uSlant.y));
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
uniform float uLevel, uFogDens;
varying float vA;
void main() {
  float a = vA * uLevel;
  if (a < 0.05) discard;
  float f = 1.0 - exp(-pow(uFogDens / gl_FragCoord.w, 2.0));
  gl_FragColor = vec4(mix(uColor, uFogColor, f), (step(0.3, a) * 0.5 + 0.3) * 0.6 * (1.0 - f));
}`;

export interface Rain {
  /** Call once per frame. `cam` is the LOCAL camera; sets G.uRain / uWet / uFlash. */
  update(cam: Camera, weather: Weather, wind: Wind, worldSec: number, seed: number): void;
  setQuality(q: Quality): void;
  dispose(): void;
}

export function createRain(scene: Scene): Rain {
  // quad: x in -1..1 across, y 0..1 along
  const geo = new InstancedBufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
  geo.setIndex([0, 1, 2, 1, 3, 2]);
  const seeds = new Float32Array(MAX * 3);
  for (let i = 0; i < seeds.length; i++) seeds[i] = hash3(i, 17, 0x5241494e) / 4294967296;
  geo.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 3));
  const cam = new Vector3();
  const mat = new ShaderMaterial({
    uniforms: {
      uTime: G.uTime,
      uFogColor: G.uFogColor,
      uFogDens: G.uFogDens,
      uColor: { value: new Vector3(0.82, 0.88, 0.96) },
      uLevel: { value: 0 },
      uBox: { value: BOX },
      uCam: { value: cam },
      uSlant: { value: new Vector2() },
      uLen: { value: 2.6 },
      uW: { value: 0.0045 },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    side: DoubleSide, // the billboard's winding flips with the view
  });
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.visible = false;
  scene.add(mesh);

  let pool: number = POOL.high;
  const fl = makeFlash();
  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let reduced = mq?.matches ?? false;
  const onMotion = (e: MediaQueryListEvent): void => {
    reduced = e.matches;
  };
  mq?.addEventListener('change', onMotion);
  const slant = mat.uniforms['uSlant']!.value as Vector2;

  return {
    setQuality(q) {
      pool = POOL[q];
    },
    update(camera, w, wind, worldSec, seed) {
      const precip = Math.min(1, w.rain + 0.5 * w.drizzle);
      G.uRain.value = precip;
      G.uWet.value = w.wet;
      cam.copy(camera.position);
      slant.set(wind.x * wind.strength * 0.25, wind.z * wind.strength * 0.25);
      const n = Math.floor(pool * Math.min(1, precip * 1.05));
      mesh.visible = n > 0;
      geo.instanceCount = n;
      mat.uniforms['uLevel']!.value = 0.45 + 0.4 * precip;
      if (reduced || w.thunder <= 0.01) G.uFlash.value = 0;
      else {
        flashAt(worldSec, seed, w.thunder, fl);
        G.uFlash.value = fl.level;
        G.uFlashAz.value = fl.az;
      }
    },
    dispose() {
      mq?.removeEventListener('change', onMotion);
      scene.remove(mesh);
      geo.dispose();
      mat.dispose();
    },
  };
}
