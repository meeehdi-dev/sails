import {
  DepthTexture, Mesh, NearestFilter, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Scene,
  ShaderMaterial, WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { MASK_LAYER } from '../boat/model.ts';
import { POST_F, POST_V } from '../shaders/index.ts';
import type { Quality } from '../settings.ts';
import { G } from '../uniforms.ts';

export const NEAR = 0.3, FAR = 3000;

export interface Renderer {
  gl: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  /** Scene without the ocean (color + depth); the water samples it for refraction / thickness. */
  underRT: WebGLRenderTarget;
  /** Two passes: scene without ocean -> underRT, full scene -> MSAA rt, then blit to screen. */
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

  return {
    gl, scene, camera, underRT,
    setDprCap(cap) { dprCap = cap; resize(); },
    setQuality(q) { quality = q; resize(); },
    render(ocean) {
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
      quadGeo.dispose(); post.dispose(); gl.dispose();
    },
  };
}
