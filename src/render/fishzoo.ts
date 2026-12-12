// ?debug&fishzoo: all species as 3D fish in a gallery over the water (toon material, outline, glow), with name labels.
import { Group, Vector3, type Mesh, type PerspectiveCamera, type Scene } from 'three';
import { createFishGeos, fishMesh, fishToon } from '../fishing/mesh.ts';
import { SPECIES } from '../fishing/species.ts';

const COLS = 6,
  SP = 3.4,
  RS = 3.1;
const _v = new Vector3();

export interface FishZoo {
  update(t: number, camera: PerspectiveCamera, bx: number, bz: number): void;
  dispose(): void;
}

export function createFishZoo(scene: Scene): FishZoo {
  const geos = createFishGeos(),
    toon = fishToon(true),
    root = new Group(),
    items: { m: Mesh; label: HTMLDivElement; x: number; y: number }[] = [];
  scene.add(root);
  const layer = document.createElement('div');
  layer.style.cssText =
    'position:fixed;inset:0;pointer-events:none;font:11px ui-monospace,Menlo,monospace;color:#fff;text-shadow:0 1px 2px #000';
  document.body.appendChild(layer);
  const rows = Math.ceil(SPECIES.length / COLS);
  SPECIES.forEach((sp, i) => {
    const m = fishMesh(geos, sp, toon.mat, toon.ink),
      size = 1.5 + Math.min(0.5, Math.log10(sp.cm[1] / 6) * 0.45); // length in the gallery follows the real size, a little
    m.scale.setScalar(size);
    m.rotation.y = -Math.PI / 2 + 0.35;
    root.add(m);
    const label = document.createElement('div');
    label.textContent = sp.name;
    label.style.cssText = 'position:absolute;transform:translate(-50%,0);white-space:nowrap';
    layer.appendChild(label);
    items.push({ m, label, x: ((i % COLS) - (COLS - 1) / 2) * SP, y: -Math.floor(i / COLS) * RS });
  });
  return {
    update(t, camera, bx, bz) {
      const cy = 14,
        cz = bz - 22,
        mid = cy - ((rows - 1) * RS) / 2;
      camera.position.set(bx, mid, cz + 20);
      camera.lookAt(bx, mid, cz);
      camera.updateMatrixWorld(); // project() below needs this frame's camera
      for (const it of items) {
        it.m.position.set(bx + it.x, cy + it.y + Math.sin(t + it.x) * 0.06, cz);
        _v.copy(it.m.position).project(camera);
        it.label.style.display = _v.z < 1 ? '' : 'none';
        it.label.style.left = `${(_v.x * 0.5 + 0.5) * innerWidth}px`;
        it.label.style.top = `${(-_v.y * 0.5 + 0.5) * innerHeight + 22}px`;
      }
    },
    dispose() {
      root.removeFromParent();
      layer.remove();
      geos.dispose();
      toon.dispose();
    },
  };
}
