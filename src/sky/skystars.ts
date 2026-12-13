// Found stars shine in the sky (soft glints, faint lines to found neighbours), and the hidden star that is twinkling shimmers.
// Drawn right after the dome (additive, no depth), so clouds, islands and the sea cover them. Buffers are rebuilt on change only.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  LineSegments,
  Points,
  ShaderMaterial,
  type PerspectiveCamera,
  type Scene,
} from 'three';
import { SKYLINES_F, SKYLINES_V, SKYSTARS_F, SKYSTARS_V } from '../shaders/index.ts';
import { G } from '../uniforms.ts';
import type { Star } from './constellations.ts';
import type { SkyView } from './skylog.ts';

const R = 850,
  MAX_VIEWS = 12,
  MAX_STARS = 1 + MAX_VIEWS * 20,
  MAX_LINES = MAX_VIEWS * 24;

export interface SkyStars {
  /** Draws the found stars of these constellations (the newest `MAX_VIEWS`). */
  setFound(views: readonly SkyView[]): void;
  /** The twinkling hidden star, or null. */
  setHint(star: Star | null): void;
  /** Per frame. `bright` 0..1 night-and-weather visibility; `twinkle` 0..1 hint envelope; `scope` 0..1 zoom; `pulse` 0..1 completion. */
  update(camera: PerspectiveCamera, bright: number, twinkle: number, scope: number, pulse: number): void;
  dispose(): void;
}

export function createSkyStars(scene: Scene): SkyStars {
  const pos = new Float32Array(MAX_STARS * 3),
    size = new Float32Array(MAX_STARS),
    kind = new Float32Array(MAX_STARS),
    lpos = new Float32Array(MAX_LINES * 6);
  kind[0] = 1;
  size[0] = 1;
  const pg = new BufferGeometry(),
    lg = new BufferGeometry();
  const pPos = new BufferAttribute(pos, 3),
    pSize = new BufferAttribute(size, 1),
    pKind = new BufferAttribute(kind, 1),
    lPos = new BufferAttribute(lpos, 3);
  pg.setAttribute('position', pPos);
  pg.setAttribute('aSize', pSize);
  pg.setAttribute('aKind', pKind);
  lg.setAttribute('position', lPos);
  const common = { blending: AdditiveBlending, depthTest: false, depthWrite: false, transparent: false } as const;
  const u = {
    uPx: { value: 1 },
    uBright: { value: 0 },
    uTwinkle: { value: 0 },
    uScope: { value: 0 },
    uPulse: { value: 0 },
    uTime: G.uTime,
  };
  const pm = new ShaderMaterial({ ...common, uniforms: u, vertexShader: SKYSTARS_V, fragmentShader: SKYSTARS_F }),
    lm = new ShaderMaterial({ ...common, uniforms: u, vertexShader: SKYLINES_V, fragmentShader: SKYLINES_F });
  const points = new Points(pg, pm),
    lines = new LineSegments(lg, lm);
  for (const o of [lines, points]) {
    o.frustumCulled = false;
    o.visible = false;
    scene.add(o);
  }
  lines.renderOrder = -9;
  points.renderOrder = -8;
  let nStars = 1,
    nLines = 0,
    hint = false;
  const range = (): void => {
    pg.setDrawRange(hint ? 0 : 1, hint ? nStars : nStars - 1);
    lg.setDrawRange(0, nLines * 2);
  };

  return {
    setFound(views) {
      nStars = 1;
      nLines = 0;
      for (const v of views.slice(-MAX_VIEWS)) {
        const at = new Int16Array(v.c.stars.length).fill(-1);
        v.c.stars.forEach((s, i) => {
          if (!((v.mask >> i) & 1)) return;
          at[i] = nStars;
          pos.set([s.x * R, s.y * R, s.z * R], nStars * 3);
          size[nStars] = s.size;
          kind[nStars++] = 0;
        });
        for (const [a, b] of v.c.lines) {
          const ia = at[a]!,
            ib = at[b]!;
          if (ia < 0 || ib < 0 || nLines >= MAX_LINES) continue;
          lpos.set(pos.subarray(ia * 3, ia * 3 + 3), nLines * 6);
          lpos.set(pos.subarray(ib * 3, ib * 3 + 3), nLines * 6 + 3);
          nLines++;
        }
      }
      pPos.needsUpdate = pSize.needsUpdate = pKind.needsUpdate = lPos.needsUpdate = true;
      range();
    },
    setHint(star) {
      hint = star !== null;
      if (star) {
        pos[0] = star.x * R;
        pos[1] = star.y * R;
        pos[2] = star.z * R;
        pPos.needsUpdate = true;
      }
      range();
    },
    update(camera, bright, twinkle, scope, pulse) {
      const on = (bright > 0.01 && nStars > 1) || (hint && twinkle > 0.01 && bright > 0.01);
      points.visible = lines.visible = on;
      if (!on) return;
      points.position.copy(camera.position);
      lines.position.copy(camera.position);
      u.uBright.value = bright;
      u.uTwinkle.value = twinkle;
      u.uScope.value = scope;
      u.uPulse.value = pulse;
      // point sizes are authored for a 1080 px tall view at 60 degrees; zooming in makes the same star look bigger, gently
      u.uPx.value = (G.uRes.value.y / 1080) * Math.sqrt(60 / camera.fov);
    },
    dispose() {
      scene.remove(points, lines);
      pg.dispose();
      lg.dispose();
      pm.dispose();
      lm.dispose();
    },
  };
}
