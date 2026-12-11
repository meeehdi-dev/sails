import {
  DepthTexture, DoubleSide, Mesh, MeshDepthMaterial, NearestFilter, OrthographicCamera, PerspectiveCamera, PlaneGeometry, RedFormat, Scene,
  ShaderMaterial, Vector3, WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { MASK_LAYER } from '../boat/model.ts';
import { POST_F, POST_V } from '../shaders/index.ts';
import type { Quality } from '../settings.ts';
import { G } from '../uniforms.ts';
import { SHADOW_LAYER } from './toon.ts';

export const NEAR = 0.3, FAR = 3000;
/** Shadow map coverage (metres, a square around the boat) and the depth range of the light camera. */
const SHADOW_SIZE = 160, SHADOW_DEPTH = 240;
const _c = new Vector3(), _r = new Vector3(), _u = new Vector3();

export interface Renderer {
  gl: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  /** Scene without the ocean (color + depth); the water samples it for refraction / thickness. */
  underRT: WebGLRenderTarget;
  /** Shadows on/off (the pass is skipped entirely when off). Set from the quality preset / ?shadows= / debug panel. */
  shadows: boolean;
  /** Where the shadow map is centred: LOCAL position (x, z) plus the floating origin (world = local + origin). Call before render. */
  setShadowFocus(x: number, z: number, ox: number, oz: number): void;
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

  const opts = { minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: true } as const;
  const rt = new WebGLRenderTarget(16, 16, { ...opts, samples: 4, stencilBuffer: true }) // stencil: the boat water mask;
  const underRT = new WebGLRenderTarget(16, 16, { ...opts, samples: 0, depthTexture: new DepthTexture(16, 16) });

  const post = new ShaderMaterial({
    uniforms: { tDiffuse: { value: rt.texture } },
    depthTest: false, depthWrite: false, vertexShader: POST_V, fragmentShader: POST_F,
  });
  const postScene = new Scene();
  const postCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new PlaneGeometry(2, 2);
  const quad = new Mesh(quadGeo, post);
  quad.frustumCulled = false;
  postScene.add(quad);

  // Shadow pass: depth of the casters (SHADOW_LAYER) from an ortho camera along the shadow light. R8 colour target only because three wants one.
  const shadowCam = new OrthographicCamera(-SHADOW_SIZE / 2, SHADOW_SIZE / 2, SHADOW_SIZE / 2, -SHADOW_SIZE / 2, 0, SHADOW_DEPTH);
  shadowCam.layers.set(SHADOW_LAYER);
  const depthMat = new MeshDepthMaterial({ side: DoubleSide, colorWrite: false });
  let shadowRT: WebGLRenderTarget | null = null, shadowRes = 0;
  let fx = 0, fz = 0, fox = 0, foz = 0;

  function renderShadow(res: number): void {
    if (shadowRes !== res) {
      shadowRT?.dispose(); shadowRT?.depthTexture?.dispose();
      shadowRT = new WebGLRenderTarget(res, res, { format: RedFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: new DepthTexture(res, res) });
      shadowRes = res;
      G.uShadowMap.value = shadowRT.depthTexture;
      G.uShadowTexel.value.set(SHADOW_SIZE / res, 1 / res, SHADOW_DEPTH);
    }
    // Light basis; the centre is snapped to whole texels in light space, in WORLD coordinates (stable while sailing, and across rebases).
    const d = G.uShadowDir.value, texel = SHADOW_SIZE / res;
    _r.set(d.z, 0, -d.x).normalize();             // right = up(0,1,0) x dir
    _u.crossVectors(d, _r);                       // up = dir x right
    _c.set(fx, 0, fz);
    const wx = fx + fox, wz = fz + foz;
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

  let dprCap = 2, quality: Quality = 'high';

  function resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap), W = innerWidth, H = innerHeight;
    gl.setPixelRatio(dpr);
    gl.setSize(W, H);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    const ih = Math.round(H * dpr), iw = Math.round(W * dpr);
    rt.setSize(iw, ih);
    if (quality === 'low') underRT.setSize(1, 1);
    else if (quality === 'medium') underRT.setSize(Math.ceil(iw / 2), Math.ceil(ih / 2));
    else underRT.setSize(iw, ih);
    G.uRes.value.set(iw, ih);
  }
  addEventListener('resize', resize);
  resize();

  const api: Renderer = {
    gl, scene, camera, underRT, shadows: true,
    setShadowFocus(x, z, ox, oz) { fx = x; fz = z; fox = ox; foz = oz; },
    setDprCap(cap) { dprCap = cap; resize(); },
    setQuality(q) { quality = q; resize(); },
    render(ocean) {
      if (api.shadows && G.uShadowStrength.value > 0) {
        renderShadow(quality === 'high' ? 2048 : 1024);
        G.uShadowOn.value = 1;
      } else {
        G.uShadowOn.value = 0;
        if (shadowRT && !api.shadows) { shadowRT.dispose(); shadowRT.depthTexture?.dispose(); shadowRT = null; shadowRes = 0; G.uShadowMap.value = null; }
      }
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
      gl.setRenderTarget(null);
      gl.render(postScene, postCam);
    },
    dispose() {
      removeEventListener('resize', resize);
      rt.dispose(); underRT.dispose(); underRT.depthTexture?.dispose();
      shadowRT?.dispose(); shadowRT?.depthTexture?.dispose(); depthMat.dispose();
      quadGeo.dispose(); post.dispose(); gl.dispose();
    },
  };
  return api;
}
