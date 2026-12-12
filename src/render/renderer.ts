import {
  Color,
  CubeCamera,
  DepthTexture,
  DoubleSide,
  HalfFloatType,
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
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { MASK_LAYER } from '../boat/model.ts';
import { POST_F, POST_V } from '../shaders/index.ts';
import type { Quality } from '../settings.ts';
import { G } from '../uniforms.ts';
import { CABIN_LAYER, LAMP_LAYER, SHADOW_LAYER } from './toon.ts';

export const NEAR = 0.3,
  FAR = 3000;
/** Shadow map coverage (metres, a square around the boat) and the depth range of the light camera. */
const SHADOW_SIZE = 160,
  SHADOW_DEPTH = 240;
/** Lamp cube shadow: range of the cube camera (m; casters beyond it are culled) and the lamp strength below which the pass is skipped. */
const LAMP_RANGE = 40,
  LAMP_MIN = 0.01;
const _c = new Vector3(),
  _r = new Vector3(),
  _u = new Vector3();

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
  /** Where the shadow map is centred: LOCAL position (x, z) plus the floating origin (world = local + origin). Call before render. */
  setShadowFocus(x: number, z: number, ox: number, oz: number): void;
  /** The cabin's camera (layer CABIN_LAYER only; the cabin lives at the scene origin, apart from the world as seen by `camera`). */
  cabinCam: PerspectiveCamera;
  /** Draw the cabin (pause menu interior) over the finished world, with a fresh depth buffer. */
  cabin: boolean;
  /** Three passes: shadow depth (casters only) -> shadowRT, then the scene without ocean -> underRT, full scene -> MSAA rt, then blit to screen. */
  render(ocean: Mesh): void;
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

  const post = new ShaderMaterial({
    uniforms: { tDiffuse: { value: rt.texture } },
    depthTest: false,
    depthWrite: false,
    vertexShader: POST_V,
    fragmentShader: POST_F,
  });
  const postScene = new Scene();
  const postCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new PlaneGeometry(2, 2);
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
    cabinCam,
    cabin: false,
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
      camera.layers.enable(MASK_LAYER);
      gl.setRenderTarget(rt);
      gl.render(scene, camera);
      if (api.cabin) {
        // Same scene, own layer and camera: drawn over the world, keeping its colour but not its depth.
        gl.autoClearColor = false;
        gl.render(scene, cabinCam);
        gl.autoClearColor = true;
      }
      gl.setRenderTarget(null);
      gl.render(postScene, postCam);
    },
    dispose() {
      removeEventListener('resize', resize);
      rt.dispose();
      underRT.dispose();
      underRT.depthTexture?.dispose();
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
