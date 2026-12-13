// The floating bottle: a cel-style glass bottle with a cork and a paper roll, bobbing on the real wave field. By day seabirds circle it
// (wildlife/flying.ts orbit), at night it glints with a faint bioluminescent shimmer. Driving within ~4 m scoops it up.
// One bottle at a time; the scheduler (spawn.ts) counts sailing time. Everything is built once: update() allocates nothing.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Euler,
  Group,
  Mesh,
  ShaderMaterial,
  TorusGeometry,
  Vector3,
  type Scene,
} from 'three';
import { MASK_LAYER } from '../boat/model.ts';
import { waveHeight } from '../ocean/waves.ts';
import { addOutlined, toonMat } from '../render/toon.ts';
import { TOON_F } from '../shaders/index.ts';
import { G } from '../uniforms.ts';
import type { ThemeId } from '../world/themes.ts';
import { RING_BIRDS, type FlockSite } from '../wildlife/flock.ts';
import { makeBottle, type Bottle, type BottleKind } from './content.ts';
import { createBottleTimer, nearbySpot, placeBottle } from './spawn.ts';

export const PICKUP_R = 4,
  /** A bottle left this far behind is let go (the next one is scheduled as usual). */
  LOSE_R = 900;
const SCALE = 2.2, // a real bottle is half a metre: this one has to be readable from a boat
  SCOOP_S = 0.45,
  POP_DELAY_S = 0.3;

export type BottleSound = 'clink' | 'cork-pop' | 'splash-small-1';
export interface BottleDeps {
  getSeed(): number;
  /** Debug ?city override: names cities the way the game shows them. */
  cityTheme: ThemeId | null;
  /** City ids already visited (a light bottle points somewhere new). */
  known(): readonly string[];
  /** Hidden spots already found (a hint bottle points somewhere new). */
  secrets(): readonly string[];
  /** The point birds should circle by day, or null. */
  setOrbit(site: FlockSite | null, warm: boolean): void;
  /** Local coordinates (world - origin), like the listener. */
  play(sound: BottleSound, lx: number, y: number, lz: number): void;
  /** `debug`: a ?debug bottle (never saved). */
  onPickup(b: Bottle, debug: boolean): void;
  /** Debug: force a kind (or 'any'). */
  forceKind: BottleKind | 'any' | null;
  /** A thrown-by-a-player bottle floating near (x, z) to find, or null. Asked when the timer fires (~1 in 3), see `remoteFirst`. */
  remote(x: number, z: number): { bottle: Bottle; x: number; z: number } | null;
  /** Debug: ask for a remote bottle whenever none floats, ignoring the timer and the 1-in-3 roll. */
  remoteFirst: boolean;
}

/** Share of scheduled bottles that come from the remote pool when one is in range. */
export const REMOTE_SHARE = 1 / 3;

export interface BottleBoat {
  x: number;
  z: number;
  yaw: number;
  speed: number;
}
export interface Bottles {
  /** `playing` gates the timer and the pickup; the bottle keeps bobbing in the pause menus. `night` is 0..1. */
  update(dt: number, T: number, boat: BottleBoat, ox: number, oz: number, night: number, playing: boolean): void;
  /** Debug: drop a bottle a few metres ahead of the boat. */
  spawnNear(boat: BottleBoat, ahead?: number): void;
  /** A bottle you threw: arcs from (fx, fz) to (tx, tz), splashes and sinks. */
  toss(fx: number, fz: number, tx: number, tz: number): void;
  /** Debug: a fresh bottle as if just picked up. */
  fresh(boat: BottleBoat): Bottle;
  readonly active: boolean;
  /** Id of the bottle now floating (so a refetch does not offer it twice), or null. */
  readonly floatingId: string | null;
  dispose(): void;
}

const GLINT_V = /* glsl */ `
uniform vec3 uPos; uniform vec2 uRes; uniform float uS0, uPx;
varying vec2 vP; varying float vD;
void main(){
  vD = length(uPos - cameraPosition);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vP = position.xy;
  float size = max(uS0, vD * uPx * 1.1547 / uRes.y); // never below uPx pixels (half-size)
  gl_Position = projectionMatrix * viewMatrix * vec4(uPos + (right * position.x + up * position.y) * size, 1.0);
}`;
const GLINT_F = /* glsl */ `
uniform vec3 uColor, uFogColor; uniform float uA, uFogDens, uFogMul;
varying vec2 vP; varying float vD;
void main(){
  float r = length(vP);
  if (r > 1.0 || uA < 0.003) discard;
  float core = exp(-r * r * 28.0), halo = pow(1.0 - r, 3.0) * 0.5;
  float f = 1.0 - exp(-pow(vD * uFogDens * uFogMul, 2.0));
  gl_FragColor = vec4(mix(uColor, vec3(1.0), core * 0.5) * (core * 1.6 + halo) * uA * (1.0 - f), 1.0);
}`;

const _e = new Euler(),
  _c = new Color();

export function createBottles(scene: Scene, deps: BottleDeps): Bottles {
  const rng = Math.random;
  const timer = createBottleTimer(rng);
  const root = new Group();
  root.visible = false;
  scene.add(root);

  // glass: the toon shader with an alpha (so the paper shows through), no outline
  const glass = toonMat(0xa9e3d6, { emissive: 0x16403c });
  glass.fragmentShader =
    'uniform float uAlpha;\n' + TOON_F.replace('applyFog(col,vW,uFogMul),1.0)', 'applyFog(col,vW,uFogMul),uAlpha)');
  glass.uniforms['uAlpha'] = { value: 0.38 };
  glass.transparent = true;
  glass.depthWrite = false;
  const cork = toonMat(0xb98a55),
    paper = toonMat(0xf1e6c8, { emissive: 0x3a3226 }),
    ribbon = toonMat(0xb64a3c);

  // The bottle lies along +x, neck toward +x. Built once, in metres, scaled by SCALE.
  const bodyGeo = new CapsuleGeometry(0.13, 0.34, 3, 10).rotateZ(Math.PI / 2).translate(-0.05, 0, 0);
  const neckGeo = new CylinderGeometry(0.05, 0.065, 0.2, 8).rotateZ(-Math.PI / 2).translate(0.3, 0, 0);
  const corkGeo = new CylinderGeometry(0.055, 0.048, 0.08, 8).rotateZ(-Math.PI / 2).translate(0.44, 0, 0);
  const rollGeo = new CylinderGeometry(0.058, 0.058, 0.4, 8).rotateZ(Math.PI / 2).translate(-0.02, 0, 0);
  const bandGeo = new TorusGeometry(0.06, 0.012, 5, 10).rotateY(Math.PI / 2).translate(-0.02, 0, 0);
  const shell = new Group();
  shell.scale.setScalar(SCALE);
  addOutlined(shell, rollGeo, paper, 0.012);
  shell.add(new Mesh(bandGeo, ribbon));
  addOutlined(shell, corkGeo, cork, 0.012);
  const bodyMesh = new Mesh(bodyGeo, glass),
    neckMesh = new Mesh(neckGeo, glass);
  bodyMesh.renderOrder = neckMesh.renderOrder = 3;
  shell.add(bodyMesh, neckMesh);
  root.add(shell);

  // glint sprite (additive, fogs less than geometry)
  const quad = new BufferGeometry();
  quad.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
  quad.setIndex([0, 1, 2, 1, 3, 2]);
  const gPos = new Vector3(),
    gCol = new Color(),
    gA = { value: 0 },
    gS = { value: 0.8 };
  const glintMat = new ShaderMaterial({
    uniforms: {
      uFogColor: G.uFogColor,
      uFogDens: G.uFogDens,
      uRes: G.uRes,
      uPos: { value: gPos },
      uColor: { value: gCol },
      uA: gA,
      uS0: gS,
      uPx: { value: 7 },
      uFogMul: { value: 0.3 },
    },
    vertexShader: GLINT_V,
    fragmentShader: GLINT_F,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
  });
  const glint = new Mesh(quad, glintMat);
  glint.layers.set(MASK_LAYER); // additive sprites stay out of the under-water pass
  glint.frustumCulled = false;
  root.add(glint);

  let cur: Bottle | null = null,
    x = 0,
    z = 0,
    yaw = 0,
    age = 0,
    scoop = -1, // seconds since pickup, -1 = not picked up
    popped = true,
    phase = 0,
    curDebug = false;

  function drop(b: Bottle, sx: number, sz: number, debug = false): void {
    cur = b;
    curDebug = debug;
    x = sx;
    z = sz;
    yaw = rng() * Math.PI * 2;
    phase = rng() * 6.28;
    age = 0;
    scoop = -1;
    popped = true;
    const site: FlockSite = {
      x: sx,
      z: sz,
      count: RING_BIRDS,
      radius: 25 + rng() * 5,
      altitude: 25 + rng() * 10,
      dir: rng() < 0.5 ? 1 : -1,
      phase: rng(),
    };
    deps.setOrbit(site, debug);
  }
  // the thrown bottle: a copy of the shell sharing its geometry and materials
  const flying = shell.clone();
  const flyRoot = new Group();
  flyRoot.visible = false;
  flyRoot.add(flying);
  scene.add(flyRoot);
  let tossT = -1,
    tfx = 0,
    tfz = 0,
    ttx = 0,
    ttz = 0,
    splashed = false;
  const TOSS_S = 0.9,
    SINK_S = 1.6;
  function release(): void {
    cur = null;
    root.visible = false;
    deps.setOrbit(null, false);
  }
  const fresh = (bx: number, bz: number): Bottle =>
    makeBottle(rng, {
      seed: deps.getSeed(),
      x: bx,
      z: bz,
      kind: deps.forceKind,
      known: deps.known(),
      secrets: deps.secrets(),
      force: deps.cityTheme,
    });

  return {
    get active() {
      return cur !== null;
    },
    get floatingId() {
      return cur?.id ?? null;
    },
    fresh: (boat) => fresh(boat.x, boat.z),
    toss(fx, fz, tx, tz) {
      tossT = 0;
      tfx = fx;
      tfz = fz;
      ttx = tx;
      ttz = tz;
      splashed = false;
    },
    spawnNear(boat, ahead) {
      const s = nearbySpot(boat.x, boat.z, boat.yaw, ahead);
      drop(fresh(s.x, s.z), s.x, s.z, true);
    },
    update(dt, T, boat, ox, oz, night, playing) {
      if (tossT >= 0) {
        tossT += dt;
        const u = Math.min(1, tossT / TOSS_S),
          fx = tfx + (ttx - tfx) * u,
          fz = tfz + (ttz - tfz) * u;
        if (u >= 1 && !splashed) {
          splashed = true;
          deps.play('splash-small-1', ttx - ox, 0, ttz - oz);
        }
        const sink = Math.max(0, tossT - TOSS_S) / SINK_S;
        if (sink >= 1) {
          tossT = -1;
          flyRoot.visible = false;
        } else {
          flyRoot.visible = true;
          flyRoot.position.set(
            fx - ox,
            waveHeight(fx, fz, T) + 1.2 * Math.sin(Math.PI * u) * 2.5 - sink * 0.5,
            fz - oz,
          );
          flying.rotation.set(0, 0, Math.min(tossT, TOSS_S) * 7);
          flyRoot.scale.setScalar(1 - sink * sink);
        }
      }
      // one bottle at a time: the timer rests while one floats
      if (!cur && playing) {
        const due = timer.step(dt, boat.speed);
        const rem = deps.remoteFirst || (due && rng() < REMOTE_SHARE) ? deps.remote(boat.x, boat.z) : null;
        if (rem) drop(rem.bottle, rem.x, rem.z);
        else if (due) {
          const s = placeBottle(rng, boat.x, boat.z, boat.yaw, deps.getSeed());
          if (s) drop(fresh(s.x, s.z), s.x, s.z);
          else timer.retry();
        }
      }
      if (!cur) return;
      age += dt;
      const d = Math.hypot(boat.x - x, boat.z - z);
      if (scoop < 0 && d > LOSE_R) return release();
      if (scoop < 0 && playing && d < PICKUP_R) {
        scoop = 0;
        popped = false;
        deps.play('clink', x - ox, 0.2, z - oz);
      }
      let lift = 0,
        k = 1;
      if (scoop >= 0) {
        scoop += dt;
        if (!popped && scoop >= POP_DELAY_S) {
          popped = true;
          deps.play('cork-pop', x - ox, 0.6, z - oz);
        }
        const u = Math.min(1, scoop / SCOOP_S);
        lift = u * 0.9;
        k = 1 - u * u;
        if (u >= 1) {
          const b = cur,
            dbg = curDebug;
          release();
          deps.onPickup(b, dbg);
          return;
        }
      }
      // ride the waves: height at the centre, tilt from the slope 0.6 m either way
      const h = waveHeight(x, z, T),
        sx = (waveHeight(x + 0.6, z, T) - waveHeight(x - 0.6, z, T)) / 1.2,
        sz = (waveHeight(x, z + 0.6, T) - waveHeight(x, z - 0.6, T)) / 1.2;
      root.visible = true;
      root.position.set(x - ox, h - 0.04 + lift + Math.sin(T * 1.3 + phase) * 0.02, z - oz);
      // slope tilt in the world frame, then spin; a slow drift of heading and a small neck-up rest angle
      root.quaternion.setFromEuler(_e.set(-Math.atan(sz) * 0.9, 0, Math.atan(sx) * 0.9 + 0.12, 'XZY'));
      shell.rotation.set(0, yaw + Math.sin(T * 0.11 + phase) * 0.35, 0);
      root.scale.setScalar(Math.max(k, 1e-3));
      // glint: bioluminescent shimmer at night, a faint sun-glass sparkle by day
      const tw = Math.pow(Math.max(0, Math.sin(T * 1.9 + phase)), 6);
      const a = night * (0.3 + 0.25 * Math.sin(T * 0.9 + phase) + 0.9 * tw) + (1 - night) * 0.35 * tw;
      gA.value = Math.max(0, a) * Math.min(1, age / 2) * k;
      gCol.copy(_c.setRGB(0.35, 0.95, 0.85).lerp(_c.setRGB(1, 0.97, 0.85), 1 - night));
      gPos.set(0, 0.25, 0).applyQuaternion(root.quaternion).multiplyScalar(k).add(root.position);
      gS.value = 0.5 + 0.4 * tw;
    },
    dispose() {
      release();
      root.removeFromParent();
      flyRoot.removeFromParent();
      // The tree owns everything except the two source geometries addOutlined copied (flat copy + hull); each is disposed once.
      root.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        (o.geometry as BufferGeometry).dispose();
        (o.material as ShaderMaterial).dispose();
      });
      rollGeo.dispose();
      corkGeo.dispose();
    },
  };
}
