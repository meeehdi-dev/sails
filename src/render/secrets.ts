// Hidden spots, rendered: a half-sunk wreck, a rock arch, a little cove with a beach and a cave. Low-poly and cel-shaded like
// the islands. Built per spot when it comes within RENDER_R (rebuilt on a cell change), moved with the floating origin.
import {
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  DoubleSide,
  Group,
  Mesh,
  Shape,
  SphereGeometry,
  TorusGeometry,
  type BufferGeometry,
  type Scene,
  type ShaderMaterial,
} from 'three';
import { CELL } from '../world/gen.ts';
import type { Origin } from '../world/origin.ts';
import { secretsNear, type Secret, type SecretKind } from '../world/secrets.ts';
import type { ThemeId } from '../world/themes.ts';
import { addOutlined, markShadow, toonMat } from './toon.ts';

/** Spots this close (m) to the boat are built; fog hides them well before that. */
const RENDER_R = 900;

export interface SecretsView {
  /** Builds / drops spots when the boat changed cell (or `force`); cheap no-op otherwise. */
  update(x: number, z: number, force?: boolean): void;
  /** Move every spot by the origin (call after the origin changed). */
  reposition(): void;
  setWorld(seed: number): void;
  dispose(): void;
}

function wreck(g: Group, wood: ShaderMaterial, ribs: ShaderMaterial, rag: ShaderMaterial): void {
  // side profile (x along the keel, y up), extruded across the beam: bow raised, stern castle, deck broken open amidships
  const p = new Shape();
  p.moveTo(-4.6, -2.2);
  p.lineTo(-5, 2.2);
  p.lineTo(-3.2, 2.4);
  p.lineTo(-2.4, 1.2);
  p.lineTo(1.5, 0.9);
  p.lineTo(3.6, 1.8);
  p.lineTo(5.6, 4.2);
  p.lineTo(4.8, -2.2);
  p.closePath();
  const hull = new ExtrudeGeometry(p, { depth: 3.4, bevelEnabled: false }).translate(0, 0, -1.7);
  const body = new Group();
  addOutlined(body, hull, wood, 0.12);
  // broken ribs standing out of the open midship
  for (let i = 0; i < 5; i++) {
    const x = -1.8 + i * 0.95,
      h = 1.6 + ((i * 37) % 5) * 0.28;
    for (const s of [-1, 1]) {
      const m = addOutlined(body, new CylinderGeometry(0.1, 0.16, h, 4).translate(0, h / 2, 0), ribs, 0.05);
      m.position.set(x, 1.0, s * 1.55);
      m.rotation.z = s * 0.1 * (i - 2);
    }
  }
  const mast = addOutlined(body, new CylinderGeometry(0.16, 0.26, 6.2, 5).translate(0, 3.1, 0), ribs, 0.06);
  mast.position.set(-0.4, 1, 0);
  mast.rotation.set(0.06, 0, -0.38);
  const sail = new Mesh(new ConeGeometry(1.1, 2.4, 3).translate(0, -1.2, 0), rag);
  sail.position.set(1.6, 4.7, 0.1);
  sail.rotation.set(0, 0.4, 0.2);
  body.add(sail);
  // listing, and sunk so the keel is deep: the hull pokes out ~2.5 m
  body.rotation.set(0.14, 0, -0.1);
  body.position.y = -0.5;
  g.add(body);
}

function arch(g: Group, rock: ShaderMaterial, rock2: ShaderMaterial): void {
  const span = addOutlined(g, new TorusGeometry(5.5, 1.9, 5, 8, Math.PI).scale(1, 1, 1.5), rock, 0.14);
  span.position.y = 0.2;
  for (const s of [-1, 1]) {
    const pil = addOutlined(g, new CylinderGeometry(2.3, 3.3, 7, 6, 2).translate(0, -1.5, 0), rock2, 0.14);
    pil.position.set(s * 5.5, 0, 0);
    pil.scale.z = 1.4;
    pil.rotation.y = s * 0.5;
    const cap = addOutlined(g, new SphereGeometry(1.3, 5, 4).translate(0, 0, 0), rock, 0.1);
    cap.position.set(s * 8.2, -0.2, 1.6 * s);
  }
}

function cove(
  g: Group,
  sand: ShaderMaterial,
  rock: ShaderMaterial,
  dark: ShaderMaterial,
  wood: ShaderMaterial,
  flag: ShaderMaterial,
): void {
  // a pocket beach in the lee of a rock: sand disc (waterline radius ~8.8 m, matching the 8 m solid), rock behind, cave mouth in it
  addOutlined(g, new CylinderGeometry(8, 12, 3, 9).translate(0, -0.9, 0), sand, 0.12);
  const back = addOutlined(g, new ConeGeometry(6.4, 8.5, 6).translate(0, 4.25, 0), rock, 0.16);
  back.position.set(0, 0.3, -3.6);
  back.scale.x = 1.35;
  const side = addOutlined(g, new ConeGeometry(3, 4.2, 5).translate(0, 2.1, 0), rock, 0.12);
  side.position.set(-5.4, 0.2, -0.6);
  // cave: a dark flattened dome in the rock's face
  const cave = new Mesh(new SphereGeometry(2, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.1, 0.7), dark);
  cave.position.set(0, 0.35, 1.7);
  g.add(cave);
  // a signpost with a red pennant, and a few stones: somebody was here once
  const post = addOutlined(g, new CylinderGeometry(0.07, 0.09, 2.6, 5).translate(0, 1.3, 0), wood, 0.04);
  post.position.set(3.6, 0.4, 3.2);
  const pen = new Mesh(new ConeGeometry(0.4, 1.1, 3).rotateZ(-Math.PI / 2).translate(0.6, 0, 0), flag);
  pen.position.set(3.6, 2.5, 3.2);
  g.add(pen);
  for (const [x, z, s] of [
    [-3.2, 3.6, 0.5],
    [-2.5, 4.2, 0.35],
    [2.2, 4.6, 0.4],
  ] as const) {
    const st = addOutlined(g, new SphereGeometry(s, 5, 4), rock, 0.04);
    st.position.set(x, 0.5, z);
  }
}

export function createSecrets(
  scene: Scene,
  origin: Origin,
  seed: number,
  forceTheme: ThemeId | null = null,
): SecretsView {
  const wood = toonMat(0x5b4330),
    ribs = toonMat(0x7a5a3a),
    rag = toonMat(0xd9cdb0, { side: DoubleSide }),
    rock = toonMat(0x8b8780),
    rock2 = toonMat(0x77736e),
    sand = toonMat(0xe8d49a),
    dark = toonMat(0x14141c),
    flag = toonMat(0xc8453a, { side: DoubleSide });
  const shared = new Set<ShaderMaterial>([wood, ribs, rag, rock, rock2, sand, dark, flag]);
  const live = new Map<string, { s: Secret; group: Group }>();
  const near: Secret[] = [];
  let cellX = NaN,
    cellZ = NaN;

  const build = (s: Secret): Group => {
    const g = new Group();
    const kinds: Record<SecretKind, () => void> = {
      wreck: () => wreck(g, wood, ribs, rag),
      arch: () => arch(g, rock, rock2),
      cove: () => cove(g, sand, rock, dark, wood, flag),
    };
    kinds[s.kind]();
    markShadow(g);
    g.rotation.y = s.yaw;
    g.position.set(s.x - origin.x, 0, s.z - origin.z);
    scene.add(g);
    return g;
  };
  const remove = (g: Group): void => {
    scene.remove(g);
    g.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      (o.geometry as BufferGeometry).dispose();
      const m = o.material as ShaderMaterial;
      if (!shared.has(m)) m.dispose(); // outline materials are per mesh
    });
  };
  function clear(): void {
    for (const l of live.values()) remove(l.group);
    live.clear();
    cellX = cellZ = NaN;
  }

  return {
    update(x, z, force = false) {
      const cx = Math.floor(x / CELL),
        cz = Math.floor(z / CELL);
      if (cx === cellX && cz === cellZ && !force) return;
      [cellX, cellZ] = [cx, cz];
      secretsNear((cx + 0.5) * CELL, (cz + 0.5) * CELL, RENDER_R, seed, near, forceTheme);
      const want = new Set(near.map((s) => s.id));
      for (const [id, l] of live)
        if (!want.has(id)) {
          remove(l.group);
          live.delete(id);
        }
      for (const s of near) if (!live.has(s.id)) live.set(s.id, { s, group: build(s) });
    },
    reposition() {
      for (const { s, group } of live.values()) group.position.set(s.x - origin.x, 0, s.z - origin.z);
    },
    setWorld(sd) {
      clear();
      seed = sd;
    },
    dispose() {
      clear();
      for (const m of shared) m.dispose();
    },
  };
}
