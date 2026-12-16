import {
  Color,
  CubeCamera,
  DepthTexture,
  DoubleSide,
  HalfFloatType,
  LinearFilter,
  Mesh,
  MeshDepthMaterial,
  NearestFilter,
  WebGLCubeRenderTarget,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  RedFormat,
  Scene,
  ShaderLib,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { MASK_LAYER } from '../boat/model.ts';
import { BLOOM_F, GOD_F, POST_F, POST_V, UWRAYS_F } from '../shaders/index.ts';
import type { Quality } from '../settings.ts';
import { G } from '../uniforms.ts';
import { smoothstep as smooth } from '../sky/time.ts';
import { CABIN_LAYER, LAMP_LAYER, SHADOW_LAYER } from './toon.ts';

export const NEAR = 0.3,
  FAR = 3000;
/** Shadow map coverage (metres, a square around the boat) and the depth range of the light camera. */
const SHADOW_SIZE = 160,
  SHADOW_DEPTH = 240;
/** Lamp cube shadow: range of the cube camera (m; casters beyond it are culled) and the lamp strength below which the pass is skipped. */
const LAMP_RANGE = 40,
  LAMP_MIN = 0.01;
const _p = new Vector4(),
  _c = new Vector3(),
  _r = new Vector3(),
  _u = new Vector3();

export interface PostFx {
  haze: number;
  bloom: number;
  grade: number;
  vignette: number;
  grain: number;
  /** Lens: sun/moon flare. */
  flare: number;
  /** Screen-space reflections in the water (needs the under pass: off on low / in the cabin). */
  reflect: number;
}
export const defaultFx = (): PostFx => ({
  haze: 0,
  bloom: 0.5,
  grade: 1,
  vignette: 0,
  grain: 0,
  flare: 1,
  reflect: 1,
});

export interface Renderer {
  gl: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  /** Scene without the ocean (color + depth); the water samples it for refraction / thickness. */
  underRT: WebGLRenderTarget;
  /** Shadows on/off (the pass is skipped entirely when off). Set from the quality preset / ?shadows= / debug panel. */
  shadows: boolean;
  /** Debug (?sunshadow=0 / ?lampshadow=0): skip the sun/moon shadow pass / the lamp cube. */
  sunShadow: boolean;
  lampShadow: boolean;
  /** Godray strength multiplier (0 = off; debug slider). Skipped entirely on quality 'low'. */
  godrays: number;
  /** Post-stack strengths (0 = off; debug sliders / ?post=0). Quality gates the costly ones: low = grade/vignette/grain only, medium adds haze/bloom/flare. */
  fx: PostFx;
  /** Where the shadow map is centred: LOCAL position (x, z) plus the floating origin (world = local + origin). Call before render. */
  setShadowFocus(x: number, z: number, ox: number, oz: number): void;
  /** The cabin's camera (layer CABIN_LAYER only; the cabin lives at the scene origin, apart from the world as seen by `camera`). */
  cabinCam: PerspectiveCamera;
  /** Draw the cabin (pause menu interior) over the finished world, with a fresh depth buffer. */
  cabin: boolean;
  /** Three passes: shadow depth (casters only) -> shadowRT, then the scene without ocean -> underRT, full scene -> MSAA rt, then blit to screen. */
  render(ocean: Mesh): void;
  /** Surface height change per metre along world x / z at the camera (set before render; the post pass bends the waterline with it). */
  waterGrad: Vector2;
  /** Cap on devicePixelRatio (re-runs resize). */
  setDprCap(cap: number): void;
  /** high: full-res under pass; medium: half-res; low: no under pass (the water is opaque, see Ocean.setQuality). */
  setQuality(q: Quality): void;
  dispose(): void;
}

export function createRenderer(container: HTMLElement): Renderer {
  const gl = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  container.appendChild(gl.domElement);
  const scene = new Scene();
  const camera = new PerspectiveCamera(60, 1, NEAR, FAR);
  const cabinCam = new PerspectiveCamera(55, 1, 0.05, 40);
  cabinCam.layers.set(CABIN_LAYER);

  const opts = { minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: true } as const;
  const rt = new WebGLRenderTarget(16, 16, { ...opts, samples: 4, stencilBuffer: true }); // stencil: the boat water mask;
  const underRT = new WebGLRenderTarget(16, 16, { ...opts, samples: 0, depthTexture: new DepthTexture(16, 16) });

  // Godrays: quarter-res radial blur of a sky mask (built from the under pass's depth), added in the post pass.
  const raysRT = new WebGLRenderTarget(16, 16, {
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer: false,
  });
  const god = new ShaderMaterial({
    uniforms: {
      tDepth: { value: underRT.depthTexture },
      uSun: { value: new Vector2() },
      uCamY: { value: new Vector3() },
      uAspect: { value: 1 },
      uSteps: { value: 32 },
    },
    depthTest: false,
    depthWrite: false,
    vertexShader: POST_V,
    fragmentShader: GOD_F,
  });
  // Toon bloom: bright pass (into A) + separable blur (A -> B -> A), quarter res, LDR like the scene.
  const bloomOpts = { minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false } as const;
  const bloomA = new WebGLRenderTarget(16, 16, bloomOpts),
    bloomB = new WebGLRenderTarget(16, 16, bloomOpts);
  const bloomU = (src: WebGLRenderTarget, dx: number, dy: number): Record<string, { value: unknown }> => ({
    tSrc: { value: src.texture },
    uTexel: { value: new Vector2(1, 1) },
    uDir: { value: new Vector2(dx, dy) },
  });
  const bloomMat = (src: WebGLRenderTarget, dx: number, dy: number, defines: Record<string, string> = {}) =>
    new ShaderMaterial({
      uniforms: bloomU(src, dx, dy),
      defines,
      depthTest: false,
      depthWrite: false,
      vertexShader: POST_V,
      fragmentShader: BLOOM_F,
    });
  const bloomBright = bloomMat(rt, 0, 0, { BRIGHT: '' }),
    bloomH = bloomMat(bloomA, 1, 0),
    bloomV = bloomMat(bloomB, 0, 1);
  const quadGeo = new PlaneGeometry(2, 2);
  const fsq = new Mesh(quadGeo, god); // one fullscreen quad; each pass swaps its material
  fsq.frustumCulled = false;
  const fxScene = new Scene();
  fxScene.add(fsq);
  function pass(mat: ShaderMaterial, target: WebGLRenderTarget | null): void {
    fsq.material = mat;
    gl.setRenderTarget(target);
    gl.render(fxScene, postCam);
  }
  const _l = new Vector3();

  /** Project the stronger of sun/moon; returns the ray strength (0 = skip) and fills the god uniforms + post tint. */
  function prepareGod(): number {
    flareK = 0;
    const sunY = G.uSunDir.value.y,
      moonY = G.uMoonDir.value.y,
      sc = G.uSunCol.value,
      mc = G.uMoonCol.value,
      sAmt = smooth(sunY, -0.02, 0.05) * Math.max(sc.r, sc.g, sc.b),
      mAmt = 0.3 * smooth(moonY, -0.02, 0.05) * Math.max(mc.r, mc.g, mc.b) * 2.2,
      sun = sAmt >= mAmt,
      dir = sun ? G.uSunDir.value : G.uMoonDir.value,
      col = sun ? sc : mc,
      amt = Math.min(sun ? sAmt : mAmt, 1);
    if (amt < 0.02) return 0;
    camera.updateMatrixWorld(); // this frame's camera (also refreshes matrixWorldInverse)
    camera.getWorldDirection(_l);
    const facing = _l.dot(dir);
    if (facing < 0.05) return 0; // behind the camera
    // project the light as a direction (w = 0): exact, no parallax from the camera moving
    _p.set(dir.x, dir.y, dir.z, 0).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
    _l.set(_p.x / _p.w, _p.y / _p.w, 0);
    const ox = Math.max(Math.abs(_l.x) - 1, 0),
      oy = Math.max(Math.abs(_l.y) - 1, 0),
      off = 1 - Math.min(1, Math.hypot(ox, oy) / 1.2); // fade as the light leaves the screen
    const k = amt * off * smooth(facing, 0.05, 0.4);
    if (k < 0.01) return 0;
    const u = god.uniforms,
      e = camera.matrixWorld.elements,
      th = Math.tan((camera.fov * Math.PI) / 360);
    (u['uSun']!.value as Vector2).set(_l.x * 0.5 + 0.5, _l.y * 0.5 + 0.5);
    (u['uCamY']!.value as Vector3).set(e[1]! * th * camera.aspect, e[5]! * th, -e[9]!);
    u['uAspect']!.value = camera.aspect;
    u['uSteps']!.value = quality === 'high' ? 32 : 16;
    const m = Math.max(col.r, col.g, col.b, 1e-3);
    rayCol.setRGB(col.r / m, col.g / m, col.b / m);
    (post.uniforms['uLight']!.value as Vector2).copy(u['uSun']!.value as Vector2);
    flareK = k * Math.min(G.uGodWeather.value, 1) * (sun ? 1 : 0.2); // the moon's flare is much weaker
    return k * G.uGodWeather.value * (sun ? 0.6 : 0.3);
  }
  const rayCol = new Color();
  let flareK = 0;

  /** Set the post uniforms: strengths gated by quality / cabin, grade from the sun's elevation, camera basis for depth -> distance. */
  function prepareFx(): void {
    const u = post.uniforms,
      f = api.fx,
      hi = quality !== 'low' && !api.cabin, // needs the under pass' depth
      e = G.uSunDir.value.y,
      warm = smooth(e, -0.06, 0.04) * (1 - smooth(e, 0.12, 0.4)), // golden hour / sunrise bell
      night = 1 - smooth(e, -0.16, 0.06);
    u['uDepthOn']!.value = hi ? 1 : 0;
    u['uSnow']!.value = quality === 'high' && hi ? 1 : 0;
    const air = camera.position.y >= G.uWaterY.value; // haze / flare / godrays assume air
    u['uHaze']!.value = hi && air ? f.haze : 0;
    u['uBloom']!.value = hi ? f.bloom : 0;
    u['uFlare']!.value = hi && air ? flareK * f.flare : 0; // needs the depth for occlusion
    u['uGrade']!.value = f.grade;
    u['uVig']!.value = f.vignette;
    u['uGrain']!.value = f.grain;
    (u['uHi']!.value as Vector3).set(
      1 + 0.09 * warm - 0.07 * night,
      1 + 0.02 * warm - 0.01 * night,
      1 - 0.1 * warm + 0.07 * night,
    );
    (u['uSh']!.value as Vector3).set(
      1 - 0.06 - 0.08 * night + 0.03 * warm,
      1 - 0.01 - 0.03 * night,
      1 + 0.07 + 0.1 * night - 0.03 * warm,
    );
    (u['uSatCon']!.value as Vector2).set(1.12 + 0.1 * warm - 0.04 * night, 0.4 - 0.1 * night);
    const t = Math.tan((camera.fov * Math.PI) / 360),
      m = camera.matrixWorld.elements;
    (u['uCamR']!.value as Vector3).set(m[0]! * t * camera.aspect, m[1]! * t * camera.aspect, m[2]! * t * camera.aspect);
    (u['uCamU']!.value as Vector3).set(m[4]! * t, m[5]! * t, m[6]! * t);
    (u['uCamF']!.value as Vector3).set(-m[8]!, -m[9]!, -m[10]!);
  }

  const waterGrad = new Vector2();
  const post = new ShaderMaterial({
    uniforms: {
      tDiffuse: { value: rt.texture },
      tRays: { value: raysRT.texture },
      uRayCol: { value: rayCol },
      uRayStr: { value: 0 },
      uLight: { value: new Vector2() },
      uFlare: { value: 0 },
      tBloom: { value: bloomA.texture },
      tDepth: { value: underRT.depthTexture },
      uCamR: { value: new Vector3() },
      uCamU: { value: new Vector3() },
      uCamF: { value: new Vector3() },
      uCamPos: { value: camera.position },
      uHi: { value: new Vector3(1, 1, 1) },
      uSh: { value: new Vector3(1, 1, 1) },
      uSatCon: { value: new Vector2(1, 0) },
      uHaze: { value: 0 },
      uBloom: { value: 0 },
      uGrade: { value: 0 },
      uVig: { value: 0 },
      uGrain: { value: 0 },
      uDepthOn: { value: 0 },
      uRes: G.uRes,
      uTime: G.uTime,
      uFogDens: G.uFogDens,
      uSunDir: G.uSunDir,
      uSunCol: G.uSunCol,
      uFogColor: G.uFogColor,
      uZenith: G.uZenith,
      uMoonDir: G.uMoonDir,
      uMoonCol: G.uMoonCol,
      uAmbient: G.uAmbient,
      uWaterY: G.uWaterY,
      uWaterGrad: { value: waterGrad },
      uSnow: { value: 0 },
      uUwRays: { value: 0 },
    },
    defines: { Z_NEAR: NEAR.toFixed(2), Z_FAR: FAR.toFixed(1) },
    depthTest: false,
    depthWrite: false,
    vertexShader: POST_V,
    fragmentShader: POST_F,
  });
  // Underwater shafts: owns raysRT while the camera is under water (the god pass owns it in air). Shares the camera basis with post.
  const uwRays = new ShaderMaterial({
    uniforms: {
      ...G,
      tDepth: { value: underRT.depthTexture },
      uDepthOn: post.uniforms['uDepthOn']!,
      uSteps: { value: 12 },
      uCamR: post.uniforms['uCamR']!,
      uCamU: post.uniforms['uCamU']!,
      uCamF: post.uniforms['uCamF']!,
      uCamPos: post.uniforms['uCamPos']!,
    },
    defines: { Z_NEAR: NEAR.toFixed(2), Z_FAR: FAR.toFixed(1) },
    depthTest: false,
    depthWrite: false,
    vertexShader: POST_V,
    fragmentShader: UWRAYS_F,
  });
  const postScene = new Scene();
  const postCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new Mesh(quadGeo, post);
  quad.frustumCulled = false;
  postScene.add(quad);

  // Shadow pass: depth of the casters (SHADOW_LAYER) from an ortho camera along the shadow light. R8 colour target only because three wants one.
  const shadowCam = new OrthographicCamera(
    -SHADOW_SIZE / 2,
    SHADOW_SIZE / 2,
    SHADOW_SIZE / 2,
    -SHADOW_SIZE / 2,
    0,
    SHADOW_DEPTH,
  );
  shadowCam.layers.set(SHADOW_LAYER);
  const depthMat = new MeshDepthMaterial({ side: DoubleSide, colorWrite: false });
  let shadowRT: WebGLRenderTarget | null = null,
    shadowRes = 0;
  let fx = 0,
    fz = 0,
    fox = 0,
    foz = 0;

  function renderShadow(res: number): void {
    if (shadowRes !== res) {
      shadowRT?.dispose();
      shadowRT?.depthTexture?.dispose();
      shadowRT = new WebGLRenderTarget(res, res, {
        format: RedFormat,
        minFilter: NearestFilter,
        magFilter: NearestFilter,
        depthTexture: new DepthTexture(res, res),
      });
      shadowRes = res;
      G.uShadowMap.value = shadowRT.depthTexture;
      G.uShadowTexel.value.set(SHADOW_SIZE / res, 1 / res, SHADOW_DEPTH);
    }
    // Light basis; the centre is snapped to whole texels in light space, in WORLD coordinates (stable while sailing, and across rebases).
    const d = G.uShadowDir.value,
      texel = SHADOW_SIZE / res;
    _r.set(d.z, 0, -d.x).normalize(); // right = up(0,1,0) x dir
    _u.crossVectors(d, _r); // up = dir x right
    _c.set(fx, 0, fz);
    const wx = fx + fox,
      wz = fz + foz;
    const sx = Math.round((wx * _r.x + wz * _r.z) / texel) * texel - (wx * _r.x + wz * _r.z);
    const sy = Math.round((wx * _u.x + wz * _u.z) / texel) * texel - (wx * _u.x + wz * _u.z);
    _c.addScaledVector(_r, sx).addScaledVector(_u, sy);
    shadowCam.position.copy(_c).addScaledVector(d, SHADOW_DEPTH / 2);
    shadowCam.lookAt(_c);
    shadowCam.updateMatrixWorld();
    shadowCam.matrixWorldInverse.copy(shadowCam.matrixWorld).invert();
    G.uShadowMatrix.value.multiplyMatrices(shadowCam.projectionMatrix, shadowCam.matrixWorldInverse);
    scene.overrideMaterial = depthMat;
    gl.setRenderTarget(shadowRT);
    gl.render(scene, shadowCam);
    scene.overrideMaterial = null;
  }

  // Lamp shadow: a cube of linear distance from the bulb (MeshDistanceMaterial: skinning/instancing/morphs via the built-in chunks), boat casters only (LAMP_LAYER).
  // (three's MeshDistanceMaterial only works through a Light's shadow, so this is its shader with plain uniforms.)
  const distMat = new ShaderMaterial({
    uniforms: {
      referencePosition: { value: new Vector3() },
      nearDistance: { value: 0.1 },
      farDistance: { value: LAMP_RANGE },
    },
    vertexShader: ShaderLib.distance.vertexShader,
    fragmentShader:
      'uniform vec3 referencePosition; uniform float nearDistance,farDistance; varying vec3 vWorldPosition;\nvoid main(){ gl_FragColor=vec4(clamp((length(vWorldPosition-referencePosition)-nearDistance)/(farDistance-nearDistance),0.0,1.0),0.0,0.0,1.0); }',
    side: DoubleSide,
  });
  const lampCam = new CubeCamera(0.1, LAMP_RANGE, new WebGLCubeRenderTarget(16));
  lampCam.layers.set(LAMP_LAYER);
  let lampRT: WebGLCubeRenderTarget | null = null,
    lampRes = 0;
  const _clear = new Color();

  function disposeLamp(): void {
    lampRT?.dispose();
    lampRT = null;
    lampRes = 0;
    G.uLampShadowMap.value = null;
  }

  function renderLamp(res: number): void {
    if (lampRes !== res) {
      lampRT?.dispose();
      lampRT = new WebGLCubeRenderTarget(res, {
        type: HalfFloatType,
        generateMipmaps: false,
        minFilter: NearestFilter,
        magFilter: NearestFilter,
        depthBuffer: true,
      });
      lampCam.renderTarget = lampRT;
      lampRes = res;
      G.uLampShadowMap.value = lampRT.texture;
      G.uLampBias.value.set(2 / res, 0.02);
      G.uLampFar.value = LAMP_RANGE;
    }
    lampCam.position.copy(G.uLampPos.value);
    lampCam.updateMatrixWorld(true);
    distMat.uniforms['referencePosition']!.value.copy(G.uLampPos.value);
    gl.getClearColor(_clear);
    const a = gl.getClearAlpha();
    gl.setClearColor(0xffffff, 1); // R = 1: no caster
    scene.overrideMaterial = distMat;
    lampCam.update(gl, scene);
    scene.overrideMaterial = null;
    gl.setClearColor(_clear, a);
  }

  let dprCap = 2,
    quality: Quality = 'high';

  function resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap),
      W = innerWidth,
      H = innerHeight;
    gl.setPixelRatio(dpr);
    gl.setSize(W, H);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    cabinCam.aspect = camera.aspect;
    // On wide screens the room sits right of centre, leaving the left for the list menu.
    if (camera.aspect > 1.2) cabinCam.setViewOffset(W, H, -W * 0.1, 0, W, H);
    else cabinCam.clearViewOffset();
    cabinCam.updateProjectionMatrix();
    const ih = Math.round(H * dpr),
      iw = Math.round(W * dpr);
    rt.setSize(iw, ih);
    if (quality === 'low') underRT.setSize(1, 1);
    else if (quality === 'medium') underRT.setSize(Math.ceil(iw / 2), Math.ceil(ih / 2));
    else underRT.setSize(iw, ih);
    const qw = Math.max(1, Math.ceil(iw / 4)),
      qh = Math.max(1, Math.ceil(ih / 4));
    raysRT.setSize(qw, qh);
    bloomA.setSize(qw, qh);
    bloomB.setSize(qw, qh);
    bloomBright.uniforms['uTexel']!.value.set(1 / iw, 1 / ih);
    bloomH.uniforms['uTexel']!.value.set(1 / qw, 1 / qh);
    bloomV.uniforms['uTexel']!.value.set(1 / qw, 1 / qh);
    G.uRes.value.set(iw, ih);
  }
  addEventListener('resize', resize);
  resize();

  const api: Renderer = {
    gl,
    scene,
    camera,
    underRT,
    shadows: true,
    sunShadow: true,
    lampShadow: true,
    godrays: 1,
    fx: defaultFx(),
    cabinCam,
    cabin: false,
    waterGrad,
    setShadowFocus(x, z, ox, oz) {
      fx = x;
      fz = z;
      fox = ox;
      foz = oz;
    },
    setDprCap(cap) {
      dprCap = cap;
      resize();
    },
    setQuality(q) {
      quality = q;
      resize();
    },
    render(ocean) {
      if (api.shadows && api.sunShadow && G.uShadowStrength.value > 0) {
        renderShadow(quality === 'high' ? 2048 : 1024);
        G.uShadowOn.value = 1;
      } else {
        G.uShadowOn.value = 0;
        if (shadowRT && !api.shadows) {
          shadowRT.dispose();
          shadowRT.depthTexture?.dispose();
          shadowRT = null;
          shadowRes = 0;
          G.uShadowMap.value = null;
        }
      }
      const lampOn =
        api.shadows &&
        api.lampShadow &&
        quality !== 'low' &&
        Math.max(G.uLampCol.value.r, G.uLampCol.value.g, G.uLampCol.value.b) > LAMP_MIN;
      if (lampOn) renderLamp(quality === 'high' ? 512 : 256);
      else if (lampRT) disposeLamp(); // night/dusk only
      G.uLampShadowOn.value = lampOn ? 1 : 0;
      if (quality !== 'low') {
        ocean.visible = false;
        camera.layers.disable(MASK_LAYER); // the under pass has no ocean to mask
        gl.setRenderTarget(underRT);
        gl.render(scene, camera);
        ocean.visible = true;
      }
      const lit = quality !== 'low' && !api.cabin ? prepareGod() : (flareK = 0); // also feeds the flare
      const rays = api.godrays > 0 && camera.position.y >= G.uWaterY.value ? lit * api.godrays : 0;
      post.uniforms['uRayStr']!.value = rays;
      if (rays > 0) pass(god, raysRT);
      const uw = camera.position.y < G.uWaterY.value && !api.cabin && api.godrays > 0;
      post.uniforms['uUwRays']!.value = uw ? api.godrays : 0;
      if (uw) {
        camera.updateMatrixWorld();
        prepareFx(); // camera basis + depth flag for the march
        uwRays.uniforms['uSteps']!.value = quality === 'high' ? 12 : 8;
        pass(uwRays, raysRT);
      }
      G.uSSR.value = quality !== 'low' && !api.cabin ? api.fx.reflect : 0;
      camera.layers.enable(MASK_LAYER);
      gl.setRenderTarget(rt);
      gl.render(scene, camera);
      prepareFx();
      if (api.cabin) {
        // Same scene, own layer and camera: drawn over the world, keeping its colour but not its depth.
        gl.autoClearColor = false;
        gl.render(scene, cabinCam);
        gl.autoClearColor = true;
      }
      const bloom = post.uniforms['uBloom']!.value as number;
      if (bloom > 0) {
        pass(bloomBright, bloomA);
        pass(bloomH, bloomB);
        pass(bloomV, bloomA);
      }
      gl.setRenderTarget(null);
      gl.render(postScene, postCam);
    },
    dispose() {
      removeEventListener('resize', resize);
      rt.dispose();
      underRT.dispose();
      underRT.depthTexture?.dispose();
      raysRT.dispose();
      bloomA.dispose();
      bloomB.dispose();
      bloomBright.dispose();
      bloomH.dispose();
      bloomV.dispose();
      god.dispose();
      uwRays.dispose();
      shadowRT?.dispose();
      shadowRT?.depthTexture?.dispose();
      depthMat.dispose();
      disposeLamp();
      distMat.dispose();
      quadGeo.dispose();
      post.dispose();
      gl.dispose();
    },
  };
  return api;
}
