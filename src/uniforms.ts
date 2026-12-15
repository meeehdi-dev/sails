import { Color, Matrix4, Vector2, Vector3, Vector4, type CubeTexture, type Texture } from 'three';

type U<T> = { value: T };

/** Uniforms shared by every material (spread into each material's uniforms; the objects are shared by reference). */
export interface SharedUniforms {
  uTime: U<number>;
  /** CPU wave height at the camera (local Y); camera is underwater when below it. */
  uWaterY: U<number>;
  /** Floating-origin noise offset: origin mod NOISE_PERIOD (exact in float). */
  uNoiseOff: U<Vector2>;
  uWaveStr: U<number>;
  uSunDir: U<Vector3>;
  uSunCol: U<Color>;
  uMoonDir: U<Vector3>;
  /** Lunar phase 0..1 (0 new, 0.5 full). */
  uMoonPhase: U<number>;
  uMoonCol: U<Color>;
  uAmbient: U<Color>;
  uZenith: U<Color>;
  uFogColor: U<Color>;
  uFogDens: U<number>;
  uLampPos: U<Vector3>;
  uLampCol: U<Color>;
  uRes: U<Vector2>;
  uStars: U<number>;
  uTransp: U<number>;
  uScatter: U<number>;
  uSparkle: U<number>;
  uCausOn: U<number>;
  uCrest: U<number>;
  uFacets: U<number>;
  uRefr: U<number>;
  /** 0..2 screen-space water reflections (0 = off; renderer sets it, 0 on low quality / in the cabin). */
  uSSR: U<number>;
  /** 0..1 precipitation (rain + half drizzle): streaks, water ripples. */
  uRain: U<number>;
  /** 0..1 wet surfaces (deck sheen). */
  uWet: U<number>;
  /** Distant lightning: horizon glow level 0..1 and its azimuth (rad, atan(x, z)). */
  uFlash: U<number>;
  uFlashAz: U<number>;
  /** Bolt: x visibility 0..1, y azimuth (rad), z elevation of the bolt top (rad), w shape seed 0..1. */
  uBolt: U<Vector4>;
  /** 0..1 cloud cover (sky deck + puffs). */
  uCloud: U<number>;
  /** Cloud deck noise offset in cells, wrapped by the 64-cell noise period (sky.ts). */
  uDeckOff: U<Vector2>;
  /** 0..1 aurora strength (sky.frag). */
  uAurora: U<number>;
  /** 0..1.5 weather scale of the godrays (grey kills them, mist boosts). */
  uGodWeather: U<number>;
  /** Directional shadow (see render/renderer.ts): depth map of the casters seen from the shadow light. */
  uShadowMap: U<Texture | null>;
  /** local (world) -> shadow clip space. */
  uShadowMatrix: U<Matrix4>;
  /** Unit vector toward the shadow light (sun by day, moon by night). */
  uShadowDir: U<Vector3>;
  /** x: metres per texel, y: 1 / map size, z: depth range in metres. */
  uShadowTexel: U<Vector3>;
  uShadowOn: U<number>;
  /** 0..1 darkness of the shadow; fades to 0 as the light nears the horizon. */
  uShadowStrength: U<number>;
  /** Lamp cube shadow (see render/renderer.ts): distance from the lamp / uLampFar, 1 = nothing. */
  uLampShadowMap: U<CubeTexture | Texture | null>;
  uLampShadowOn: U<number>;
  /** Cube far plane (m): the distance normaliser. */
  uLampFar: U<number>;
  /** x: angle of one texel (2 / face size), y: constant bias (m). */
  uLampBias: U<Vector2>;
  /** 1 when the shadow light is the moon (dims the moon term), 0 for the sun. */
  uShadowMoon: U<number>;
}

export const G: SharedUniforms = {
  uTime: { value: 0 },
  uWaterY: { value: 0 },
  uNoiseOff: { value: new Vector2() },
  uWaveStr: { value: 1 },
  uSunDir: { value: new Vector3(0, 1, 0) },
  uSunCol: { value: new Color() },
  uMoonDir: { value: new Vector3(0, -1, 0) },
  uMoonPhase: { value: 0.5 },
  uMoonCol: { value: new Color() },
  uAmbient: { value: new Color() },
  uZenith: { value: new Color() },
  uFogColor: { value: new Color() },
  uFogDens: { value: 0.0024 },
  uLampPos: { value: new Vector3() },
  uLampCol: { value: new Color() },
  uRes: { value: new Vector2(1, 1) },
  uStars: { value: 0 },
  uTransp: { value: 1 },
  uScatter: { value: 1 },
  uSparkle: { value: 1 },
  uCausOn: { value: 1 },
  uCrest: { value: 1 },
  uFacets: { value: 0.6 },
  uRefr: { value: 0.5 },
  uSSR: { value: 0 },
  uRain: { value: 0 },
  uWet: { value: 0 },
  uFlash: { value: 0 },
  uFlashAz: { value: 0 },
  uBolt: { value: new Vector4() },
  uCloud: { value: 0.15 },
  uDeckOff: { value: new Vector2() },
  uAurora: { value: 0 },
  uGodWeather: { value: 1 },
  uShadowMap: { value: null },
  uShadowMatrix: { value: new Matrix4() },
  uShadowDir: { value: new Vector3(0, 1, 0) },
  uShadowTexel: { value: new Vector3(0.1, 1 / 1024, 100) },
  uShadowOn: { value: 0 },
  uShadowStrength: { value: 0 },
  uShadowMoon: { value: 0 },
  uLampShadowMap: { value: null },
  uLampShadowOn: { value: 0 },
  uLampFar: { value: 12 },
  uLampBias: { value: new Vector2(2 / 512, 0.02) },
};

/** Must match the comment in noise.glsl. */
export const NOISE_PERIOD = 16384;
/** uTime wraps here to keep float precision. */
export const TIME_PERIOD = 3600;
