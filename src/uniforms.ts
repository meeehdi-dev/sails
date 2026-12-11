import { Color, Vector2, Vector3 } from 'three';

type U<T> = { value: T };

/** Uniforms shared by every material (spread into each material's uniforms; the objects are shared by reference). */
export interface SharedUniforms {
  uTime: U<number>;
  /** Floating-origin noise offset: origin mod NOISE_PERIOD (exact in float). */
  uNoiseOff: U<Vector2>;
  uWaveStr: U<number>;
  uSunDir: U<Vector3>;
  uSunCol: U<Color>;
  uMoonDir: U<Vector3>;
  uMoonCol: U<Color>;
  uAmbient: U<Color>;
  uZenith: U<Color>;
  uFogColor: U<Color>;
  uFogDens: U<number>;
  uLampPos: U<Vector3>;
  uLampCol: U<Color>;
  uRes: U<Vector2>;
  uBelly: U<number>;
  uStars: U<number>;
  uTransp: U<number>;
  uScatter: U<number>;
  uSparkle: U<number>;
  uCausOn: U<number>;
  uCrest: U<number>;
  uFacets: U<number>;
  uRefr: U<number>;
}

export const G: SharedUniforms = {
  uTime: { value: 0 }, uNoiseOff: { value: new Vector2() }, uWaveStr: { value: 1 },
  uSunDir: { value: new Vector3(0, 1, 0) }, uSunCol: { value: new Color() },
  uMoonDir: { value: new Vector3(0, -1, 0) }, uMoonCol: { value: new Color() },
  uAmbient: { value: new Color() }, uZenith: { value: new Color() }, uFogColor: { value: new Color() }, uFogDens: { value: 0.011 },
  uLampPos: { value: new Vector3() }, uLampCol: { value: new Color() },
  uRes: { value: new Vector2(1, 1) }, uBelly: { value: 0 }, uStars: { value: 0 },
  uTransp: { value: 1 }, uScatter: { value: 1 }, uSparkle: { value: 1 }, uCausOn: { value: 1 },
  uCrest: { value: 1 }, uFacets: { value: 0.6 }, uRefr: { value: 0.5 },
};

/** Must match the comment in noise.glsl. */
export const NOISE_PERIOD = 16384;
/** uTime wraps here to keep float precision. */
export const TIME_PERIOD = 3600;
