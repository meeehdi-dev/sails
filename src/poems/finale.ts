// Finale lantern: one lantern floating over the nearest revealed finale (within SHOW_R of the boat).
// Visual only (the tracker records 'found'). Built once; moved, retinted and hidden, never rebuilt.
// When the finale in view gets found, the lantern sinks and dims over SINK_S seconds, then hides.
import { Color, Group, Mesh, type Scene, type ShaderMaterial } from 'three';
import { catalog } from '../assets/catalog.ts';
import { farFlat, waveHeight } from '../ocean/waves.ts';
import { disposeInstance, instantiate, loadModel, type Instance } from '../render/models.ts';
import { toonMat } from '../render/toon.ts';
import { THEMES } from '../world/themes.ts';
import type { Poems, PoemFinale } from './poems.ts';

const SHOW_R = 800,
  SINK_S = 6,
  SINK_Y = 2.5, // m
  SINK_TILT = 0.3, // rad
  SLOPE_D = 1.5, // m, half the span the surface slope is sampled over (about the lantern's size)
  SLOPE_K = 0.6; // share of the wave slope the lantern follows (a little less than the water: it has weight)

export interface FinaleLantern {
  update(dt: number, T: number, bx: number, bz: number, ox: number, oz: number, night: number): void;
  dispose(): void;
}

export function createFinaleLantern(scene: Scene, poems: Poems): FinaleLantern {
  const root = new Group(),
    light: ShaderMaterial = toonMat(0xffffff, { emissive: 0, vertexColors: true }), // own material: instantiate() shares toon materials by colour
    glow = new Color(),
    tint = new Color();
  root.visible = false;
  scene.add(root);

  let inst: Instance | null = null,
    disposed = false;
  const entry = catalog.models['lantern'];
  if (entry)
    loadModel(entry.url)
      .then((m) => {
        if (disposed) return;
        inst = instantiate(m, { outline: 0.04 });
        inst.root.traverse((o) => {
          if (o instanceof Mesh && o.name === 'Light') o.material = light;
        });
        root.add(inst.root);
      })
      .catch(() => {}); // no lantern, no finale marker; the poem still works

  let nearId: string | null = null,
    nx = 0,
    nz = 0,
    sink = -1; // seconds into the sink, -1 = not sinking

  return {
    update(dt, T, bx, bz, ox, oz, night) {
      if (!inst) return;
      const list = poems.finales();
      let best: PoemFinale | null = null,
        bd = SHOW_R * SHOW_R,
        stillThere = false;
      for (const f of list) {
        if (f.cityId === nearId) stillThere = true;
        const d = (f.x - bx) ** 2 + (f.z - bz) ** 2;
        if (d < bd) {
          bd = d;
          best = f;
        }
      }
      // the finale we were showing is gone from the list: found -> sink; merely out of range stays a normal hide
      if (nearId && !stillThere && sink < 0 && poems.found().some((p) => p.cityId === nearId)) sink = 0;
      if (best && (best.cityId !== nearId || sink >= 0)) {
        if (best.cityId !== nearId) {
          const p = THEMES[best.theme].palette.accent;
          (light.uniforms['uColor']!.value as Color).setHex(p[0]!);
          glow.setHex(p[1] ?? p[0]!);
        }
        sink = -1; // another finale took over
      }
      if (best) {
        nearId = best.cityId;
        nx = best.x;
        nz = best.z;
      } else if (sink < 0) nearId = null;

      if (sink >= 0) {
        sink += dt;
        if (sink >= SINK_S) {
          sink = -1;
          nearId = null;
        }
      }
      root.visible = nearId !== null;
      if (!root.visible) return;

      const k = sink < 0 ? 0 : sink / SINK_S,
        e = k * k * (3 - 2 * k); // smoothstep
      tint.copy(glow).multiplyScalar((0.15 + 0.85 * night) * (1 - e));
      (light.uniforms['uEmissive']!.value as Color).copy(tint);
      const flat = farFlat(nx, nz, bx, bz),
        k2 = (SLOPE_K * flat) / (2 * SLOPE_D),
        sx = (waveHeight(nx + SLOPE_D, nz, T) - waveHeight(nx - SLOPE_D, nz, T)) * k2,
        sz = (waveHeight(nx, nz + SLOPE_D, T) - waveHeight(nx, nz - SLOPE_D, T)) * k2;
      root.position.set(nx - ox, waveHeight(nx, nz, T) * flat + Math.sin(T * 1.3) * 0.08 - SINK_Y * e, nz - oz);
      // tilt with the surface: up leans toward the normal (-dh/dx, 1, -dh/dz)
      root.rotation.set(
        Math.sin(T * 0.7) * 0.03 + SINK_TILT * e - Math.atan(sz),
        Math.sin(T * 0.25) * 0.2,
        Math.sin(T * 0.9) * 0.04 + Math.atan(sx),
      );
    },
    dispose() {
      disposed = true;
      scene.remove(root);
      if (inst) disposeInstance(inst);
      light.dispose();
    },
  };
}
