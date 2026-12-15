// Finale lantern ring: a ring of 7 floating paper lanterns over the nearest revealed finale (within SHOW_R of the boat).
// Visual only (the tracker records 'found'). Built once; the ring is moved, retinted and hidden, never rebuilt.
import {
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  SphereGeometry,
  type BufferGeometry,
  type Scene,
  type ShaderMaterial,
} from 'three';
import { waveHeight } from '../ocean/waves.ts';
import { addOutlined, toonMat } from '../render/toon.ts';
import { THEMES } from '../world/themes.ts';
import type { Poems, PoemFinale } from './poems.ts';

const COUNT = 7,
  SHOW_R = 800,
  RING_R = 14,
  SPIN = 0.15; // rad/s

export interface FinaleRing {
  update(dt: number, T: number, bx: number, bz: number, ox: number, oz: number, night: number): void;
  dispose(): void;
}

export function createFinaleRing(scene: Scene, poems: Poems): FinaleRing {
  const root = new Group(),
    body = toonMat(0xffffff, { emissive: 0, side: DoubleSide }),
    cap = toonMat(0x3a2a22),
    geos: BufferGeometry[] = [new SphereGeometry(0.9, 8, 6).scale(1, 1.25, 1), new CylinderGeometry(0.5, 0.65, 0.2, 8)],
    lanterns: Group[] = [],
    tint = new Color(),
    glow = new Color();
  for (let i = 0; i < COUNT; i++) {
    const g = new Group();
    addOutlined(g, geos[0]!, body, 0.05);
    const c = addOutlined(g, geos[1]!, cap, 0.05);
    c.position.y = 1.2;
    lanterns.push(g);
    root.add(g);
  }
  root.visible = false;
  scene.add(root);

  let near: PoemFinale | null = null,
    rot = 0;

  return {
    update(dt, T, bx, bz, ox, oz, night) {
      // nearest finale in range (the list is tiny: one per solved-but-unfound poem)
      let best: PoemFinale | null = null,
        bd = SHOW_R * SHOW_R;
      for (const f of poems.finales()) {
        const d = (f.x - bx) ** 2 + (f.z - bz) ** 2;
        if (d < bd) {
          bd = d;
          best = f;
        }
      }
      if (best !== near) {
        near = best;
        if (best) {
          const p = THEMES[best.theme].palette.accent;
          (body.uniforms['uColor']!.value as Color).setHex(p[0]!);
          glow.setHex(p[1] ?? p[0]!);
        }
      }
      root.visible = near !== null;
      if (!near) return;
      tint.copy(glow).multiplyScalar(0.15 + 0.85 * night);
      (body.uniforms['uEmissive']!.value as Color).copy(tint);
      rot += dt * SPIN;
      root.position.set(near.x - ox, 0, near.z - oz);
      for (let i = 0; i < COUNT; i++) {
        const a = rot + (i / COUNT) * Math.PI * 2,
          lx = Math.cos(a) * RING_R,
          lz = Math.sin(a) * RING_R,
          l = lanterns[i]!;
        l.position.set(lx, waveHeight(near.x + lx, near.z + lz, T) + 1.0 + Math.sin(T * 1.3 + i * 2.1) * 0.08, lz);
        l.rotation.y = -a;
      }
    },
    dispose() {
      scene.remove(root);
      root.traverse((o) => {
        if (o instanceof Mesh && o.material !== body && o.material !== cap) (o.material as ShaderMaterial).dispose(); // outlines
      });
      for (const g of geos) g.dispose();
      for (const l of lanterns) l.traverse((o) => o instanceof Mesh && o.geometry.dispose());
      body.dispose();
      cap.dispose();
    },
  };
}
