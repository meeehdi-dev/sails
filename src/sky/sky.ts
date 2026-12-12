import {
  Color,
  DirectionalLight,
  Group,
  IcosahedronGeometry,
  Mesh,
  ShaderMaterial,
  SphereGeometry,
  BackSide,
  type BufferGeometry,
  type Scene,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { flat, toonMat } from '../render/toon.ts';
import { SKY_F, SKY_V } from '../shaders/index.ts';
import { G } from '../uniforms.ts';
import { hash3, noise3 } from '../world/rng.ts';
import { type Wind } from '../world/wind.ts';
import { computeEnvironment, makeEnvironment, smoothstep, type Environment } from './time.ts';

export interface Sky {
  dome: Mesh;
  env: Environment;
  /** Place the clouds around the boat (world coords; `ox`/`oz` = floating origin, `wind`/`dt` advance the drift). */
  updateClouds(boatX: number, boatZ: number, ox: number, oz: number, wind: Wind, dt: number): void;
  /** Apply the hour to lights + uniforms. */
  update(hour: number, moonPhase: number): void;
}

const CLOUD_TILE = 2000,
  CLOUD_COUNT = 40;
/** Cloud drift speed (m/s) at full wind strength. */
const CLOUD_SPEED = 3.5;
const wrap = (v: number, n: number): number => ((v % n) + n) % n;
const rand = (i: number, k: number): number => hash3(i, k, 0x5eed) / 4294967296;

/** Fractal noise (3 octaves) in about [-1, 1]. */
function fbm(x: number, y: number, z: number, seed: number): number {
  let v = 0;
  for (let o = 0, f = 1, amp = 0.5; o < 3; o++, f *= 2.1, amp *= 0.5)
    v += amp * (noise3(x * f, y * f, z * f, seed + o) * 2 - 1);
  return v / 0.875;
}

/** One cloud: a row of noise-lumped puffs (biggest in the middle) with a flat-ish base, merged into one flat-shaded mesh. */
function cloudGeometry(i: number): BufferGeometry {
  const n = 4 + Math.floor(rand(i, 0) * 4),
    len = 20 + n * 9,
    puffs: BufferGeometry[] = [];
  for (let k = 0; k < n; k++) {
    const t = n === 1 ? 0 : k / (n - 1) - 0.5, // -0.5..0.5 along the cloud
      r = (10 + rand(i, k + 1) * 6) * (1 - Math.abs(t) * 0.8),
      cx = t * len + (rand(i, k + 20) - 0.5) * 4,
      cz = (rand(i, k + 40) - 0.5) * 14,
      cy = r * 0.25 + rand(i, k + 60) * 2;
    const g = new IcosahedronGeometry(1, 2),
      pos = g.attributes['position']!;
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v),
        yy = pos.getY(v),
        z = pos.getZ(v);
      // Sample in world-ish space so neighbouring puffs share lumps.
      const wx = cx + x * r,
        wz = cz + z * r,
        bump = 1 + 0.3 * fbm(wx * 0.12, yy * r * 0.12, wz * 0.12, i * 7),
        py = Math.max(cy + yy * r * bump * 0.5, -1 + fbm(wx * 0.05, 0, wz * 0.05, i * 7 + 3) * 0.6);
      pos.setXYZ(v, cx + x * r * bump * 1.2, py, cz + z * r * bump * 0.9);
    }
    puffs.push(g);
  }
  const merged = mergeGeometries(puffs);
  for (const g of puffs) g.dispose();
  return flat(merged);
}

export function createSky(scene: Scene): Sky {
  const dome = new Mesh(
    new SphereGeometry(900, 32, 16),
    new ShaderMaterial({
      uniforms: { ...G },
      side: BackSide,
      depthWrite: false,
      depthTest: false,
      vertexShader: SKY_V,
      fragmentShader: SKY_F,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  scene.add(dome);

  // Lights are kept as state holders (the shaders read the uniforms).
  const sunLight = new DirectionalLight(0xffffff, 1);
  const moonLight = new DirectionalLight(0x8fa8ff, 0);
  scene.add(sunLight, moonLight);

  // Clouds live in world space on a CLOUD_TILE square that wraps around the boat, drifting with the wind.
  const cloudMat = toonMat(0xffffff, { fogMul: 0.3 });
  const clouds = new Group();
  scene.add(clouds);
  const shapes = Array.from({ length: 12 }, (_, i) => cloudGeometry(i));
  const cloudBase: { x: number; z: number; s: number }[] = [];
  for (let i = 0; i < CLOUD_COUNT; i++) {
    const s = 0.8 + rand(i, 101) * 0.9,
      m = new Mesh(shapes[i % shapes.length], cloudMat);
    m.position.y = 60 + rand(i, 102) * 50;
    m.rotation.y = rand(i, 103) * Math.PI;
    cloudBase.push({ x: rand(i, 104) * CLOUD_TILE, z: rand(i, 105) * CLOUD_TILE, s });
    clouds.add(m);
  }

  let driftX = 0,
    driftZ = 0; // integrated wind drift (the wind direction varies, so wind*t would jump)
  const env = makeEnvironment();
  const set = (c: Color, v: readonly [number, number, number]): void => {
    c.setRGB(v[0], v[1], v[2]);
  };
  return {
    dome,
    env,
    updateClouds(boatX, boatZ, ox, oz, wind, dt) {
      driftX += wind.x * wind.strength * CLOUD_SPEED * dt;
      driftZ += wind.z * wind.strength * CLOUD_SPEED * dt;
      const h = CLOUD_TILE / 2;
      for (let i = 0; i < CLOUD_COUNT; i++) {
        const b = cloudBase[i]!,
          m = clouds.children[i]!;
        // Offset from the boat, wrapped into [-h, h): wrapping relative to the boat keeps it stable across rebases.
        const dx = wrap(b.x + driftX - boatX, CLOUD_TILE) - h,
          dz = wrap(b.z + driftZ - boatZ, CLOUD_TILE) - h,
          edge = 1 - smoothstep(Math.max(Math.abs(dx), Math.abs(dz)), h * 0.75, h); // shrink to 0 at the wrap seam
        m.position.x = boatX - ox + dx;
        m.position.z = boatZ - oz + dz;
        m.scale.setScalar(b.s * edge);
        m.visible = edge > 0;
      }
    },
    update(hour, moonPhase) {
      computeEnvironment(hour, env, moonPhase);
      G.uMoonPhase.value = moonPhase;
      G.uSunDir.value.set(env.sunDir[0], env.sunDir[1], env.sunDir[2]);
      G.uMoonDir.value.set(env.moonDir[0], env.moonDir[1], env.moonDir[2]);
      set(G.uSunCol.value, env.sunCol);
      set(G.uMoonCol.value, env.moonCol);
      set(G.uZenith.value, env.zenith);
      set(G.uFogColor.value, env.fog);
      set(G.uAmbient.value, env.ambient);
      G.uStars.value = env.stars;
      G.uShadowDir.value.set(env.shadowDir[0], env.shadowDir[1], env.shadowDir[2]);
      G.uShadowMoon.value = env.shadowMoon;
      G.uShadowStrength.value = env.shadowStrength;
      sunLight.position.copy(G.uSunDir.value).multiplyScalar(100);
      moonLight.position.copy(G.uMoonDir.value).multiplyScalar(100);
      sunLight.intensity = env.sunIntensity;
      moonLight.intensity = env.moonIntensity;
    },
  };
}
