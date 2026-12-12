import {
  Color,
  DirectionalLight,
  Group,
  IcosahedronGeometry,
  Mesh,
  ShaderMaterial,
  SphereGeometry,
  BackSide,
  type Scene,
} from 'three';
import { flat, toonMat } from '../render/toon.ts';
import { SKY_F, SKY_V } from '../shaders/index.ts';
import { G } from '../uniforms.ts';
import { computeEnvironment, makeEnvironment, type Environment } from './time.ts';

export interface Sky {
  dome: Mesh;
  clouds: Group;
  env: Environment;
  /** Apply the hour to lights + uniforms. */
  update(hour: number): void;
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

  const cloudMat = toonMat(0xffffff, { fogMul: 0.3 });
  const clouds = new Group();
  scene.add(clouds);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + Math.sin(i * 12.9) * 0.3,
      rad = 140 + ((i * 53) % 90),
      y = 55 + ((i * 17) % 30);
    for (let k = 0; k < 3; k++) {
      const m = new Mesh(flat(new IcosahedronGeometry(1, 1).scale(14 + k * 3, 4 + k, 9 + k * 2)), cloudMat);
      m.position.set(Math.cos(a) * rad + (k - 1) * 14, y + (k === 1 ? 3 : 0), Math.sin(a) * rad + k * 3);
      clouds.add(m);
    }
  }

  const env = makeEnvironment();
  const set = (c: Color, v: readonly [number, number, number]): void => {
    c.setRGB(v[0], v[1], v[2]);
  };
  return {
    dome,
    clouds,
    env,
    update(hour) {
      computeEnvironment(hour, env);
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
