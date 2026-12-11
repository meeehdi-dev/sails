import { BoxGeometry, BufferGeometry, ConeGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, IcosahedronGeometry, PointLight, type Scene } from 'three';
import { addOutlined, toonMat } from '../render/toon.ts';
import { G } from '../uniforms.ts';
import type { BoatState } from './physics.ts';

const HULL = 0xc4503a, WOOD = 0xd9b27c, DARK = 0x6b4a2f;

// Triangular grid (mast edge at z=0, boom along +z), double-sided, billows in the vertex shader.
function sailGeometry(): BufferGeometry {
  const N = 6, M = 6, H = 3.2, W = 2.4, pos: number[] = [], nor: number[] = [], idx: number[] = [];
  for (let i = 0; i <= N; i++) for (let j = 0; j <= M; j++) {
    const f = i / N;
    pos.push(0, f * H, (W * (1 - f) * j) / M);
    nor.push(1, 0, 0);
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
    const a = i * (M + 1) + j, b = a + 1, c = a + M + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

export interface BoatModel {
  group: Group;
  light: PointLight;
  /** Update the lamp flicker, bulb glow and the lamp uniforms. */
  updateLamp(on: boolean, t: number, fade: number): void;
  /** Apply physics state to the transform and sail; (ox, oz) is the floating origin (position is local = world - origin). */
  apply(s: BoatState, ox: number, oz: number): void;
}

/** Boat, local forward = -Z. */
export function createBoat(scene: Scene): BoatModel {
  const group = new Group();
  scene.add(group);

  addOutlined(group, new BoxGeometry(1.6, 0.7, 2.6).translate(0, 0, 0.5), toonMat(HULL), 0.07);
  const bow = new ConeGeometry(1.131, 1.8, 4).rotateY(Math.PI / 4).rotateX(-Math.PI / 2).scale(1, 0.4375, 1).translate(0, 0, -1.7);
  addOutlined(group, bow, toonMat(HULL), 0.07);
  addOutlined(group, new BoxGeometry(1.5, 0.08, 2.5).translate(0, 0.37, 0.5), toonMat(WOOD), 0.04);
  addOutlined(group, new BoxGeometry(0.8, 0.45, 0.9).translate(0, 0.6, 0.7), toonMat(0xefe3c4), 0.05);
  addOutlined(group, new CylinderGeometry(0.06, 0.08, 4.0, 6).translate(0, 2.4, -0.3), toonMat(DARK), 0.04);

  const sailPivot = new Group();
  sailPivot.position.set(0, 0.95, -0.3);
  group.add(sailPivot);
  addOutlined(sailPivot, sailGeometry(), toonMat(0xf3ead2, { side: DoubleSide, sail: 1 }), 0, true);
  addOutlined(sailPivot, new BoxGeometry(0.07, 0.07, 2.5).translate(0, 0, 1.25), toonMat(DARK), 0.03);

  // Lantern on a post at the stern.
  addOutlined(group, new CylinderGeometry(0.04, 0.05, 1.3, 5).translate(0, 1.0, 1.7), toonMat(DARK), 0.03);
  const bulbMat = toonMat(0xffc060, { emissive: 0xffa040 });
  const bulb = addOutlined(group, new IcosahedronGeometry(0.17, 1).translate(0, 1.8, 1.7), bulbMat, 0.04);
  addOutlined(group, new ConeGeometry(0.22, 0.2, 6).translate(0, 2.05, 1.7), toonMat(0x2a2a33), 0.03);
  const light = new PointLight(0xffa040, 1, 25);
  bulb.add(light);
  light.position.set(0, 1.8, 1.7);

  return {
    group, light,
    updateLamp(on, t, fade) {
      // Gentle flicker; feeds both the PointLight and the shader uniforms.
      light.intensity = on ? 1.1 * (1 + 0.04 * Math.sin(t * 11) + 0.03 * Math.sin(t * 17.3)) : 0;
      // The pool fades in daylight so it only reads at dusk/night.
      G.uLampCol.value.copy(light.color).multiplyScalar(light.intensity * fade);
      light.getWorldPosition(G.uLampPos.value);
      bulbMat.uniforms['uEmissive']!.value.setRGB(1, 0.63, 0.25).multiplyScalar(on ? 1 : 0.1);
    },
    apply(s, ox, oz) {
      group.position.set(s.x - ox, s.heave + 0.1, s.z - oz);
      group.rotation.set(s.pitch, s.yaw, s.roll, 'YXZ');
      group.updateMatrixWorld(true);
      sailPivot.rotation.y = s.sailPhi;
      G.uBelly.value = s.belly;
    },
  };
}
