// Wind trails: thin white streaks that sweep along the wind a few metres above the sea. ONE draw call: every streak is a ribbon of
// SEG quads in one BufferGeometry rewritten in place each frame. Streaks live in world coords (doubles) and are drawn local (world - origin).
import { BufferAttribute, BufferGeometry, Mesh, ShaderMaterial, type Scene } from 'three';
import type { Quality } from '../settings.ts';
import { smooth } from '../world/rng.ts';
import { alongWind, type Wind } from '../world/wind.ts';

const SEG = 10, // quads per ribbon
  MAX = 14,
  COUNT: Record<Quality, number> = { low: 5, medium: 9, high: 14 },
  RADIUS = 55, // spawn/keep radius around the boat (m)
  SPEED = 11, // m/s along the wind at strength 1: faster than the boat's 7 top speed
  LEN = 14, // streak length (m)
  WIDTH = 0.09;

const VERT = /* glsl */ `
attribute float aA;
attribute float aF;
varying float vA;
varying float vF;
void main() { vA = aA; vF = aF; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
// Hard-edged: cel steps (vA, shape) rather than a soft gradient; vF is the smooth per-streak life fade applied after the steps.
const FRAG = /* glsl */ `
uniform float uLevel;
varying float vA;
varying float vF;
void main() {
  float a = vA * uLevel;
  if (a < 0.08) discard;
  gl_FragColor = vec4(vec3(1.0), (step(0.5, a) * 0.5 + 0.2 * step(0.08, a)) * vF);
}`;

// Keep-out capsule from the camera to the boat (mid hull/sail height): trails fade out inside it so they never block the view.
const KEEP_Y = 1.5,
  KEEP_R = 3, // m, plus KEEP_GROW at the boat end
  KEEP_GROW = 1.5,
  KEEP_FEATHER = 2;
/** How far (m) past the capsule surface point (x,y,z) is; < 0 inside. Segment is camera (c) -> boat (b), both local. */
function keepGap(x: number, y: number, z: number, cx: number, cy: number, cz: number, bx: number, bz: number): number {
  const ex = bx - cx,
    ey = KEEP_Y - cy,
    ez = bz - cz,
    t = Math.min(1, Math.max(0, ((x - cx) * ex + (y - cy) * ey + (z - cz) * ez) / (ex * ex + ey * ey + ez * ez || 1)));
  return Math.hypot(x - cx - ex * t, y - cy - ey * t, z - cz - ez * t) - (KEEP_R + KEEP_GROW * t);
}

export interface WindTrails {
  /** `night` 0..1 (lamp fade); positions are world coords, `ox`/`oz` the floating origin, `cam` the local camera position. */
  update(
    dt: number,
    wind: Wind,
    boatX: number,
    boatZ: number,
    ox: number,
    oz: number,
    night: number,
    boatYaw: number,
    camX: number,
    camY: number,
    camZ: number,
  ): void;
  setQuality(q: Quality): void;
}

export function createWindTrails(scene: Scene): WindTrails {
  const pos = new Float32Array(MAX * (SEG + 1) * 2 * 3),
    alpha = new Float32Array(MAX * (SEG + 1) * 2),
    fade = new Float32Array(MAX * (SEG + 1) * 2),
    idx = new Uint16Array(MAX * SEG * 6);
  for (let i = 0; i < MAX; i++)
    for (let k = 0; k < SEG; k++) {
      const v = (i * (SEG + 1) + k) * 2,
        o = (i * SEG + k) * 6;
      idx.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], o);
    }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3).setUsage(35048));
  geo.setAttribute('aA', new BufferAttribute(alpha, 1).setUsage(35048));
  geo.setAttribute('aF', new BufferAttribute(fade, 1).setUsage(35048));
  geo.setIndex(new BufferAttribute(idx, 1));
  const mat = new ShaderMaterial({
    uniforms: { uLevel: { value: 1 } },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);

  // Per-streak state (world coords); the head travels along (dx, dz).
  const sx = new Float64Array(MAX),
    sz = new Float64Array(MAX),
    dx = new Float32Array(MAX),
    dz = new Float32Array(MAX),
    age = new Float32Array(MAX),
    life = new Float32Array(MAX),
    sy = new Float32Array(MAX),
    ph = new Float32Array(MAX),
    spd = new Float32Array(MAX);
  let follow = 0,
    n = COUNT.high,
    inited = false;

  function spawn(
    i: number,
    bx: number,
    bz: number,
    wind: Wind,
    stagger: boolean,
    ox: number,
    oz: number,
    cx: number,
    cy: number,
    cz: number,
  ): void {
    pick(i, bx, bz, wind, stagger);
    // one retry if the streak's path would cross the keep-out capsule
    if (crosses(i, ox, oz, cx, cy, cz, bx - ox, bz - oz)) pick(i, bx, bz, wind, stagger);
  }

  function crosses(i: number, ox: number, oz: number, cx: number, cy: number, cz: number, lbx: number, lbz: number) {
    for (let s = 0; s <= 8; s++) {
      const d = s * 8;
      if (keepGap(sx[i]! + dx[i]! * d - ox, sy[i]!, sz[i]! + dz[i]! * d - oz, cx, cy, cz, lbx, lbz) < KEEP_FEATHER)
        return true;
    }
    return false;
  }

  function pick(i: number, bx: number, bz: number, wind: Wind, stagger: boolean): void {
    const a = Math.random() * Math.PI * 2,
      r = Math.sqrt(Math.random()) * RADIUS;
    life[i] = 3 + Math.random() * 2;
    age[i] = stagger ? Math.random() * life[i]! : 0;
    sx[i] = bx + Math.cos(a) * r;
    sz[i] = bz + Math.sin(a) * r;
    dx[i] = wind.x;
    dz[i] = wind.z;
    sy[i] = 2.5 + Math.random() * 4.5;
    ph[i] = Math.random() * 6.28;
    spd[i] = SPEED * (0.8 + Math.random() * 0.4);
  }

  return {
    setQuality(q) {
      n = COUNT[q];
      geo.setDrawRange(0, n * SEG * 6);
    },
    update(dt, wind, bx, bz, ox, oz, night, yaw, cx, cy, cz) {
      // opacity follows how well the boat runs with the wind: a 25% floor beam/upwind, full downwind (eased ~0.7 s)
      follow += (Math.max(0, alongWind(yaw, wind)) - follow) * (1 - Math.exp(-dt * 1.5));
      mat.uniforms['uLevel']!.value =
        (0.45 + 0.65 * (1 - night) * (0.6 + 0.4 * wind.strength)) *
        (0.25 + 0.75 * follow) *
        smooth(0, 0.25, wind.strength); // fades out in a calm
      const lbx = bx - ox,
        lbz = bz - oz;
      for (let i = 0; i < n; i++) {
        if (!inited || age[i]! >= life[i]! || Math.hypot(sx[i]! - bx, sz[i]! - bz) > RADIUS * 2.2)
          spawn(i, bx, bz, wind, !inited, ox, oz, cx, cy, cz);
        age[i] = age[i]! + dt;
        const u = age[i]! / life[i]!,
          ei = Math.min(1, u * 4), // smoothstep over the first/last 25% of life (~1 s)
          eo = Math.min(1, (1 - u) * 4),
          env = ei * ei * (3 - 2 * ei) * eo * eo * (3 - 2 * eo),
          head = age[i]! * spd[i]! * (0.4 + 0.6 * wind.strength),
          px = -dz[i]!, // across-wind (horizontal)
          pz = dx[i]!;
        for (let k = 0; k <= SEG; k++) {
          const f = k / SEG,
            d = head - f * LEN * env, // tail trails behind the head; length grows in / retracts out with env
            curl = Math.sin(d * 0.22 + ph[i]!) * 1.6,
            wx = sx[i]! + dx[i]! * d + px * curl - ox,
            wz = sz[i]! + dz[i]! * d + pz * curl - oz,
            wy = sy[i]! + Math.sin(d * 0.35 + ph[i]! * 1.7) * 0.8;
          // ribbon side: perpendicular to both the streak direction and the view ray
          const vx = wx - cx,
            vy = wy - cy,
            vz = wz - cz,
            rx = -dz[i]! * vy, // cross(streak dir, view ray)
            ry = dz[i]! * vx - dx[i]! * vz,
            rz = dx[i]! * vy,
            rl = Math.hypot(rx, ry, rz) || 1,
            w = WIDTH * (0.3 + 0.7 * Math.sin(f * Math.PI)) * (1 + Math.hypot(vx, vz) * 0.02); // a touch wider far away
          const o = (i * (SEG + 1) + k) * 6,
            a = (i * (SEG + 1) + k) * 2;
          pos[o] = wx - (rx / rl) * w;
          pos[o + 1] = wy - (ry / rl) * w;
          pos[o + 2] = wz - (rz / rl) * w;
          pos[o + 3] = wx + (rx / rl) * w;
          pos[o + 4] = wy + (ry / rl) * w;
          pos[o + 5] = wz + (rz / rl) * w;
          alpha[a] = alpha[a + 1] = Math.sin(f * Math.PI) ** 0.6;
          const g = Math.min(1, Math.max(0, keepGap(wx, wy, wz, cx, cy, cz, lbx, lbz) / KEEP_FEATHER));
          fade[a] = fade[a + 1] = env * g * g * (3 - 2 * g);
        }
      }
      inited = true;
      geo.attributes['position']!.needsUpdate = true;
      geo.attributes['aA']!.needsUpdate = true;
      geo.attributes['aF']!.needsUpdate = true;
    },
  };
}
