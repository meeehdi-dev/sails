import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  TorusGeometry,
  Vector3,
  type ShaderMaterial,
} from 'three';
import { addOutlined, markShadow, toonMat } from '../render/toon.ts';

/** Ring-to-flukes length (m). */
export const TIP = 0.5;

/** Stowed, the ring sits this far above the bow so the flukes start above the gunwale (m). */
const STOW = TIP + 0.2,
  /** How far the anchor sinks below the bow (m). */
  DEPTH = 3.5,
  TRAVEL = STOW + DEPTH,
  FALL_S = 1.2, // the drop accelerates like a fall: depth = g t² / 2
  RAISE_S = 2.5, // the haul is steady
  G_FALL = (2 * TRAVEL) / (FALL_S * FALL_S),
  RAISE_V = TRAVEL / RAISE_S;

export interface Anchor {
  group: Group;
  /** The hanging part: its origin is the ring; the flukes are `TIP` m below. */
  body: Group;
  /** Ease toward `down` (true = dropped); `dt` in seconds. Hidden while stowed. */
  update(down: boolean, dt: number): void;
  /** Frees geometry and materials (the group is detached). */
  dispose(): void;
}

/** A small anchor (about 0.5 m) on a rope hanging from `bow` (boat space), under `parent`. */
export function createAnchor(parent: Group, bow: Vector3): Anchor {
  const group = new Group(),
    body = new Group(),
    mat = toonMat(0x3a3a40);
  group.position.copy(bow);
  group.visible = false;
  parent.add(group);
  group.add(body);
  // body origin = the ring at the top; the shank runs 0.5 m down
  const parts = [
    new CylinderGeometry(0.025, 0.025, 0.5, 5).translate(0, -0.3, 0), // shank
    new BoxGeometry(0.3, 0.04, 0.04).translate(0, -0.12, 0), // stock
    new ConeGeometry(0.06, 0.2, 4).rotateZ(1.0).translate(-0.1, -0.5, 0), // flukes
    new ConeGeometry(0.06, 0.2, 4).rotateZ(-1.0).translate(0.1, -0.5, 0),
    new TorusGeometry(0.04, 0.012, 4, 8).translate(0, -0.02, 0), // ring
  ];
  for (const g of parts) addOutlined(body, g, mat, 0.012);
  markShadow(body);
  // rope: pivot at the top, scaled in Y to the drop length
  const rope = new Mesh(new CylinderGeometry(0.015, 0.015, 1, 4).translate(0, -0.5, 0), toonMat(0x8a7040));
  group.add(rope);

  let drop = 0, // m travelled down from the stowed spot
    v = 0; // fall speed (m/s)
  return {
    group,
    body,
    update(down, dt) {
      if (down && drop < TRAVEL) {
        v += G_FALL * dt;
        drop = Math.min(drop + v * dt, TRAVEL);
      } else if (!down && drop > 0) {
        v = 0;
        drop = Math.max(drop - RAISE_V * dt, 0);
      } else if (down) v = 0;
      group.visible = drop > 0.001;
      body.position.y = STOW - drop;
      rope.scale.y = Math.max(drop - STOW - 0.02, 0.001);
    },
    dispose() {
      group.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        o.geometry.dispose();
        (o.material as ShaderMaterial).dispose();
      });
      group.removeFromParent();
    },
  };
}
