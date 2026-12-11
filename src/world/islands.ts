import { ConeGeometry, CylinderGeometry, Group, IcosahedronGeometry, Mesh, type Scene } from 'three';
import { addOutlined, toonMat } from '../render/toon.ts';

export interface IslandData { x: number; z: number; r: number; h: number; peak2: boolean }

// Demo islands; procedural ones replace this later.
export const ISLANDS: readonly IslandData[] = [
  { x: -70, z: -95, r: 16, h: 11, peak2: true },
  { x: 105, z: -60, r: 12, h: 8, peak2: false },
  { x: 60, z: 110, r: 20, h: 14, peak2: true },
  { x: -120, z: 50, r: 14, h: 9, peak2: false },
  { x: -20, z: 140, r: 9, h: 6, peak2: false },
];

export function createIslands(scene: Scene): Group[] {
  const sand = toonMat(0xe8d49a), grass = toonMat(0x4f9a5a), grass2 = toonMat(0x3f7f4d), rock = toonMat(0x7a7480);
  const skirt = toonMat(0xe0cc92, { caus: 1 });
  return ISLANDS.map(({ x, z, r, h, peak2 }) => {
    const g = new Group();
    g.position.set(x, 0, z);
    scene.add(g);
    addOutlined(g, new CylinderGeometry(r, r * 1.3, 3, 9).translate(0, -0.5, 0), sand, 0.4);
    // sand skirt sloping to the seabed
    g.add(new Mesh(new CylinderGeometry(r * 1.25, r * 2.4, 8.8, 28, 1, true).translate(0, -4.6, 0), skirt));
    addOutlined(g, new ConeGeometry(r * 0.72, h, 7).translate(0, 1 + h / 2 - 0.5, 0), grass, 0.4);
    if (peak2) addOutlined(g, new ConeGeometry(r * 0.45, h * 0.7, 6).translate(r * 0.55, 1 + h * 0.35 - 0.5, r * 0.2), grass2, 0.4);
    addOutlined(g, new IcosahedronGeometry(r * 0.22, 0).translate(-r * 0.9, 0.2, r * 0.3), rock, 0.3);
    return g;
  });
}
