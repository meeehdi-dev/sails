import { Mesh, PlaneGeometry, ShaderMaterial, Vector2, type Scene, type WebGLRenderTarget } from 'three';
import { toonMat } from '../render/toon.ts';
import { NEAR, FAR } from '../render/renderer.ts';
import { WATER_F, WATER_V } from '../shaders/index.ts';
import { G } from '../uniforms.ts';
import { WA, WB } from './waves.ts';
import { WAKE_N } from './wake.ts';

const SIZE = 400, SEGMENTS = 200, STEP = SIZE / SEGMENTS;

export interface Ocean {
  mesh: Mesh;
  seabed: Mesh;
  /** Uniform array for the wake (WAKE_N * 4 floats). */
  wake: Float32Array;
  /** Follow the boat, snapped to the grid step so facets don't swim. */
  follow(x: number, z: number): void;
}

export function createOcean(scene: Scene, underRT: WebGLRenderTarget): Ocean {
  const wake = new Float32Array(WAKE_N * 4);
  const oceanC = new Vector2();
  const mesh = new Mesh(
    new PlaneGeometry(SIZE, SIZE, SEGMENTS, SEGMENTS).rotateX(-Math.PI / 2),
    new ShaderMaterial({
      uniforms: {
        ...G, uWA: { value: WA }, uWB: { value: WB }, uWake: { value: wake }, uOceanC: { value: oceanC },
        tUnder: { value: underRT.texture }, tDepth: { value: underRT.depthTexture },
        uNF: { value: new Vector2(NEAR, FAR) },
      },
      vertexShader: WATER_V, fragmentShader: WATER_F,
    }),
  );
  mesh.frustumCulled = false;
  scene.add(mesh);

  // Sandy seabed that follows the boat (open water floor at y=-9).
  const seabed = new Mesh(new PlaneGeometry(420, 420).rotateX(-Math.PI / 2).translate(0, -9, 0), toonMat(0xe0cc92, { caus: 1 }));
  seabed.frustumCulled = false;
  scene.add(seabed);

  return {
    mesh, seabed, wake,
    follow(x, z) {
      mesh.position.set(Math.round(x / STEP) * STEP, 0, Math.round(z / STEP) * STEP);
      oceanC.set(mesh.position.x, mesh.position.z);
      seabed.position.set(mesh.position.x, 0, mesh.position.z);
    },
  };
}
