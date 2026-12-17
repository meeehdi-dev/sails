import {
  DoubleSide,
  Mesh,
  NotEqualStencilFunc,
  PlaneGeometry,
  RingGeometry,
  ShaderMaterial,
  Vector2,
  type Scene,
  type WebGLRenderTarget,
} from 'three';
import { OCEAN_ORDER } from '../boat/model.ts';
import { toonMat } from '../render/toon.ts';
import { NEAR, FAR } from '../render/renderer.ts';
import { SEA_FAR_F, TOON_V, WATER_F, WATER_V } from '../shaders/index.ts';
import type { Quality } from '../settings.ts';
import { G } from '../uniforms.ts';
import { CALM_L, WA, WB, WP } from './waves.ts';
import { WAKE_N } from './wake.ts';

/** World Y of the sea floor plane. */
export const SEABED_Y = -9;
const SIZE = 400,
  SEGMENTS = 200;

export interface Ocean {
  mesh: Mesh;
  seabed: Mesh;
  /** Uniform array for the wake (WAKE_N * 4 floats). */
  wake: Float32Array;
  /** Follow the boat (LOCAL coordinates), snapped to the grid step (divides the rebase, so the waves never swim). */
  follow(x: number, z: number): void;
  /** Number of valid uCalm entries (see setCalmSources). */
  setCalmCount(n: number): void;
  /** low = coarser grid + opaque water (no under pass); otherwise the full grid. Disposes the replaced geometry. */
  setQuality(q: Quality): void;
}

export function createOcean(scene: Scene, underRT: WebGLRenderTarget): Ocean {
  const wake = new Float32Array(WAKE_N * 4);
  const oceanC = new Vector2(),
    boatC = new Vector2();
  const uUnder = { value: 1 };
  const uSSRq = { value: new Vector2(20, 1.2) }; // reflection ray steps, step growth (same reach ~60 m)
  const uCalmN = { value: 0 };
  let segments = SEGMENTS,
    step = SIZE / segments;
  const mesh = new Mesh(
    new PlaneGeometry(SIZE, SIZE, SEGMENTS, SEGMENTS).rotateX(-Math.PI / 2),
    new ShaderMaterial({
      uniforms: {
        ...G,
        uWA: { value: WA },
        uWB: { value: WB },
        uWP: { value: WP },
        uCalm: { value: CALM_L },
        uCalmN,
        uWake: { value: wake },
        uOceanC: { value: oceanC },
        uBoatC: { value: boatC },
        tUnder: { value: underRT.texture },
        tDepth: { value: underRT.depthTexture },
        uNF: { value: new Vector2(NEAR, FAR) },
        uUnder,
        uSSRq,
      },
      vertexShader: WATER_V,
      fragmentShader: WATER_F,
      side: DoubleSide,
      // skip pixels the boat's water mask stenciled (hull interior); keep ops = no stencil writes
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: NotEqualStencilFunc,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = OCEAN_ORDER;
  scene.add(mesh);

  // Flat far sea out to ~2.9 km, so the plane's edge never shows once the fog lifts. A child: follows the plane, and is hidden with it in the under pass.
  const far = new Mesh(
    new RingGeometry(198, 2900, 96, 4).rotateX(-Math.PI / 2),
    new ShaderMaterial({
      uniforms: { ...G, uWA: { value: WA }, uWP: { value: WP } },
      vertexShader: TOON_V,
      fragmentShader: SEA_FAR_F,
    }),
  );
  far.frustumCulled = false;
  far.renderOrder = OCEAN_ORDER;
  mesh.add(far);

  // Sandy seabed that follows the boat (open water floor at y=-9).
  const seabed = new Mesh(
    new PlaneGeometry(420, 420).rotateX(-Math.PI / 2).translate(0, SEABED_Y, 0),
    toonMat(0xe0cc92, { caus: 1 }),
  );
  seabed.frustumCulled = false;
  scene.add(seabed);

  return {
    mesh,
    seabed,
    wake,
    setQuality(q) {
      uUnder.value = q === 'low' ? 0 : 1;
      uSSRq.value.set(q === 'high' ? 20 : 10, q === 'high' ? 1.2 : 1.55);
      const n = q === 'low' ? SEGMENTS / 2 : SEGMENTS;
      if (n === segments) return;
      mesh.geometry.dispose();
      mesh.geometry = new PlaneGeometry(SIZE, SIZE, n, n).rotateX(-Math.PI / 2);
      segments = n;
      step = SIZE / n; // step still divides the origin rebase
    },
    setCalmCount(n) {
      uCalmN.value = n;
    },
    follow(x, z) {
      boatC.set(x, z);
      mesh.position.set(Math.round(x / step) * step, 0, Math.round(z / step) * step);
      oceanC.set(mesh.position.x, mesh.position.z);
      seabed.position.set(mesh.position.x, 0, mesh.position.z);
    },
  };
}
