// Flying storks: flocks circling islands near the boat, plus one escort flock that visits the boat (flock.ts decides where/when).
// One steering loop for every bird: a desired velocity (slot velocity + gentle correction), then limited acceleration, limited turn rate, limited vertical speed.
// Positions are WORLD coordinates; every frame they are written as local = world - origin. Wing flap = per-instance morph clip (phase = clip fraction).
import { Matrix4 } from 'three';
import type { IslandData } from '../world/gen.ts';
import { SHORE } from '../world/shore.ts';
import type { Quality } from '../settings.ts';
import { TAU, clamp, poseMatrix, rand, smooth, wrapPi, yawOf, type Ctx, type Pool } from './kit.ts';
import {
  FLOCK_CAPS,
  JOIN_TIME,
  LEAVE_TIME,
  createEscort,
  flockSite,
  type EscortPhase,
  type FlockSite,
} from './flock.ts';
import { isDay } from './spawn.ts';

const FLOCK_RANGE = 350,
  FLOCK_DESPAWN = 420,
  REFRESH = 1,
  FADE = 3,
  SCALE = 1.8,
  CRUISE_CAP = 12,
  JOIN_CAP = 16,
  LEAVE_CAP = 14,
  MIN_SPEED = 6, // storks never hover
  ACCEL = 2.2, // m/s^2
  CAP_EASE = 0.4, // 1/s: the speed cap itself drifts over seconds
  CORRECT = 0.3, // 1/s: position error -> extra velocity
  MAX_TURN = 0.8, // rad/s
  TURN_EASE = 2, // 1/s: turn-rate smoothing
  MAX_VY = 2.5,
  VY_ACCEL = 1.2,
  ORBIT_SPEED = 8,
  CALL_RANGE = 90,
  SIDE = 120, // lateral distance the escort joins from
  SPAWN = 170, // ...and where it spawns (outside the fade-in)
  FAR = 220, // lateral distance it leaves to
  FADE_FAR = 170,
  FADE_NEAR = 110,
  RING_SCALE = 1.6,
  RING_MAX = 8;
/** Wing phase (clip fraction) of the fully spread glide pose: morph target 0, wings level and widest. */
export const GLIDE_PHASE = 0;

interface Bird {
  slot: number;
  x: number;
  y: number;
  z: number;
  /** Airspeed (m/s), eased speed cap, heading change (rad/s), vertical speed (m/s). */
  sp: number;
  cap: number;
  turn: number;
  vy: number;
  yaw: number;
  bank: number;
  /** Flap animation fraction 0..1 (GLIDE_PHASE = wings out). */
  ph: number;
  /** Flap speed in wingbeats per second. */
  rate: number;
  /** 0 = flapping, 1 = gliding (eased); burst/glide timer and current choice. */
  glide: number;
  modeT: number;
  burst: boolean;
  call: number;
  /** Index in the flock (orbit spacing / follow slot) and a random phase for the weave. */
  i: number;
  w: number;
}
interface Group {
  key: string;
  site: FlockSite | null;
  birds: Bird[];
  ang: number;
  grow: number;
  leaving: boolean;
  /** A bottle's bird ring: own budget outside the flock cap, drawn a bit larger so it reads from afar. */
  ring: boolean;
  /** Escort only: which side of the boat it comes from (+1 right, -1 left). */
  side: 1 | -1;
}

export interface Flying {
  update(c: Ctx, q: Quality): void;
  /** Debug: start an escort visit now. */
  forceEscort(): void;
  /** A point to circle by day (a floating bottle), or null. Counts like an island flock. */
  setOrbit(site: FlockSite | null): void;
  /** Birds currently allocated. */
  count(): number;
  clear(): void;
  dispose(): void;
}

export function createFlying(
  pools: Pool[],
  islandsNear: (x: number, z: number, radius: number, out: IslandData[]) => void,
  getSeed: () => number,
): Flying {
  const pool = (): Pool => pools[0]!;
  const escort = createEscort(Math.random);
  const groups: Group[] = [];
  const found: IslandData[] = [];
  const cand: { site: FlockSite; key: string; dist: number }[] = [];
  const _m = new Matrix4();
  let orbit: FlockSite | null = null,
    orbitKey = '',
    esc: Group | null = null,
    phase: EscortPhase = 'away',
    phaseT = 0,
    seed = NaN,
    timer = 0,
    tx = 0,
    ty = 0,
    tz = 0,
    tvx = 0,
    tvz = 0;

  function bird(g: Group, i: number, x: number, y: number, z: number, yaw: number, sp: number): void {
    const slot = pool().alloc();
    if (slot < 0) return;
    g.birds.push({
      slot,
      x,
      y,
      z,
      sp,
      cap: CRUISE_CAP,
      turn: 0,
      vy: 0,
      yaw,
      bank: 0,
      ph: Math.random(),
      rate: rand(1, 1.5),
      glide: Math.random() < 0.5 ? 1 : 0,
      modeT: rand(0, 5),
      burst: Math.random() < 0.5,
      call: rand(3, 22),
      i,
      w: rand(0, TAU),
    });
  }

  function free(g: Group): void {
    for (const b of g.birds) pool().free(b.slot);
    g.birds.length = 0;
  }

  function clear(): void {
    for (const g of groups) free(g);
    groups.length = 0;
    if (esc) free(esc);
    esc = null;
  }

  function addIsland(site: FlockSite, key: string, q: Quality, grow: number, ring = false): Group {
    const [lo, hi] = FLOCK_CAPS[q].birds;
    const g: Group = { key, site, birds: [], ang: site.phase * TAU, grow, leaving: false, ring, side: 1 };
    const n = ring ? site.count : clamp(site.count, lo, hi);
    for (let i = 0; i < n; i++) {
      const a = g.ang + site.dir * i * 0.3;
      const tan = site.dir;
      bird(
        g,
        i,
        site.x + Math.cos(a) * site.radius,
        site.altitude,
        site.z + Math.sin(a) * site.radius,
        yawOf(-Math.sin(a) * tan, Math.cos(a) * tan),
        ORBIT_SPEED,
      );
    }
    return g;
  }

  function refresh(c: Ctx, q: Quality, day: boolean): void {
    const s = getSeed();
    if (s !== seed) {
      clear();
      seed = s;
    }
    cand.length = 0;
    if (day) {
      islandsNear(c.bx, c.bz, FLOCK_DESPAWN, found);
      for (const d of found) {
        const site = flockSite(d, seed);
        if (!site) continue;
        const key = `${d.x},${d.z}`,
          dist = Math.hypot(d.x - c.bx, d.z - c.bz) - d.r * SHORE;
        const live = groups.some((g) => g.key === key);
        if (dist <= (live ? FLOCK_DESPAWN : FLOCK_RANGE)) cand.push({ site, key, dist });
      }
      cand.sort((a, b) => a.dist - b.dist);
    }
    const keep = Math.min(cand.length, FLOCK_CAPS[q].flocks);
    for (const g of groups)
      g.leaving = g.ring ? !(day && orbit && g.key === orbitKey) : !cand.some((k, i) => i < keep && k.key === g.key);
    if (day && orbit && !groups.some((g) => g.key === orbitKey)) groups.push(addIsland(orbit, orbitKey, q, 0, true));
    for (let i = 0; i < keep; i++) {
      const k = cand[i]!;
      if (!groups.some((g) => g.key === k.key)) groups.push(addIsland(k.site, k.key, q, 0));
    }
  }

  function spawnEscort(c: Ctx, q: Quality): void {
    const [lo, hi] = FLOCK_CAPS[q].escort;
    const g: Group = {
      key: 'escort',
      site: null,
      birds: [],
      ang: 0,
      grow: 1,
      leaving: false,
      ring: false,
      side: Math.random() < 0.5 ? 1 : -1,
    };
    const n = lo + Math.floor(Math.random() * (hi - lo + 1));
    for (let i = 0; i < n; i++) {
      const f = rand(-40, 40),
        r = g.side * (SPAWN + rand(-10, 10));
      bird(
        g,
        i,
        c.bx + c.rx * r + c.fx * f,
        rand(16, 24),
        c.bz + c.rz * r + c.fz * f,
        yawOf(-c.rx * g.side, -c.rz * g.side),
        10,
      );
    }
    esc = g;
  }

  /** Sets the slot (tx, ty, tz) and the slot's own velocity (tvx, tvz) for bird `b`. */
  function target(g: Group, b: Bird, c: Ctx): void {
    const s = g.site;
    if (s) {
      // a few metres of arc ahead of the bird's own spot, so the chase keeps up with the orbit
      const a = g.ang + s.dir * (b.i * 0.3 + 10 / s.radius);
      tx = s.x + Math.cos(a) * s.radius;
      tz = s.z + Math.sin(a) * s.radius;
      ty = s.altitude + Math.sin(c.T * 0.4 + b.w) * 1.2;
      tvx = -Math.sin(a) * s.dir * ORBIT_SPEED;
      tvz = Math.cos(a) * s.dir * ORBIT_SPEED;
    } else {
      // each bird wanders its own slow path within ~20 m of the boat (overhead, not ahead); join eases in from the side, leave goes off to it
      const off =
          g.side *
          (phase === 'join'
            ? SIDE * (1 - smooth(0, JOIN_TIME, phaseT))
            : phase === 'leave'
              ? FAR * smooth(0, LEAVE_TIME, phaseT)
              : phase === 'away'
                ? FAR
                : 0),
        lat = Math.sin(c.T * (0.07 + b.i * 0.013) + b.w * 3) * 13 + Math.sin(c.T * 0.23 + b.w) * 4 + off,
        fwd = 6 + Math.cos(c.T * (0.06 + b.i * 0.011) + b.w * 5) * 12 + Math.sin(c.T * 0.19 + b.w * 2) * 4;
      tx = c.bx + c.fx * fwd + c.rx * lat;
      tz = c.bz + c.fz * fwd + c.rz * lat;
      ty = 12 + (b.i % 4) * 1.5 + Math.sin(c.T * 0.3 + b.w) * 2;
      tvx = c.fx * c.speed;
      tvz = c.fz * c.speed;
    }
  }

  /** Steers and draws one group; returns how many of its birds are visible. */
  function run(g: Group, c: Ctx, day: boolean): number {
    const dt = c.dt;
    if (g.site) g.ang += g.site.dir * (ORBIT_SPEED / g.site.radius) * dt;
    const fade = smooth(0, 1, g.grow);
    let vis = 0;
    for (const b of g.birds) {
      target(g, b, c);
      // desired velocity = the slot's own velocity + a gentle pull toward the slot; the cap eases over seconds
      const wantCap = g.site ? CRUISE_CAP : phase === 'join' ? JOIN_CAP : phase === 'leave' ? LEAVE_CAP : CRUISE_CAP;
      b.cap += (wantCap - b.cap) * Math.min(1, dt * CAP_EASE);
      const dx = tvx + (tx - b.x) * CORRECT,
        dz = tvz + (tz - b.z) * CORRECT,
        want = clamp(Math.hypot(dx, dz), MIN_SPEED, b.cap);
      // heading turns at a limited, smoothed rate; speed changes at a limited acceleration
      const turnWant = clamp(wrapPi(yawOf(dx, dz) - b.yaw) * 1.5, -MAX_TURN, MAX_TURN);
      b.turn += (turnWant - b.turn) * Math.min(1, dt * TURN_EASE);
      b.yaw += b.turn * dt;
      const dsp = clamp(want - b.sp, -ACCEL * dt, ACCEL * dt);
      b.sp += dsp;
      b.x -= Math.sin(b.yaw) * b.sp * dt;
      b.z -= Math.cos(b.yaw) * b.sp * dt;
      b.vy += clamp(clamp((ty - b.y) * 0.5, -MAX_VY, MAX_VY) - b.vy, -VY_ACCEL * dt, VY_ACCEL * dt);
      b.y += b.vy * dt;
      b.bank += (clamp(b.turn * 0.9, -0.5, 0.5) - b.bank) * Math.min(1, dt * 3);
      // wings: flap bursts and glides with wings out; climbing / speeding up / joining force flapping, banking / descending force gliding
      b.modeT -= dt;
      if (b.modeT <= 0) {
        b.burst = !b.burst;
        b.modeT = b.burst ? rand(3, 6) : rand(4, 9);
      }
      const push = b.vy > 0.6 || dsp > 0.3 * ACCEL * dt || (!g.site && (phase === 'join' || phase === 'leave'));
      const wantGlide = !push && (!b.burst || b.vy < -0.6 || Math.abs(b.turn) > 0.35);
      b.glide += ((wantGlide ? 1 : 0) - b.glide) * Math.min(1, dt * 1.2);
      if (b.glide > 0.5 && b.ph === GLIDE_PHASE) {
        // held
      } else {
        let f = 1 - 0.65 * smooth(0, 0.5, b.glide);
        if (b.glide > 0.5) f *= clamp((1 - b.ph) / 0.25, 0.15, 1); // slow into the glide pose
        b.ph += dt * b.rate * f * (push ? 1.25 : 1);
        if (b.ph >= 1) b.ph = b.glide > 0.5 ? GLIDE_PHASE : b.ph - 1;
        else if (b.glide > 0.5 && b.ph > 0.995) b.ph = GLIDE_PHASE;
      }
      const bd = Math.hypot(b.x - c.bx, b.z - c.bz);
      const sc =
        SCALE *
        (g.ring ? Math.min(RING_MAX, RING_SCALE + bd / 45) : 1) *
        fade *
        (g.site ? 1 : smooth(FADE_FAR, FADE_NEAR, bd));
      if (sc > 0.05) vis++;
      pool().put(
        b.slot,
        poseMatrix(_m, b.x - c.ox, b.y, b.z - c.oz, b.yaw, clamp(b.vy * 0.06, -0.3, 0.3), b.bank, sc),
        b.ph,
      );
      // calls: daytime, 8-22 s apart, only when close
      if (day) b.call -= dt;
      if (b.call <= 0) {
        b.call = rand(8, 22);
        if (day && bd < CALL_RANGE && sc > 0.5 * SCALE) c.emit('gullCall', b.x, b.y, b.z, 0.5);
      }
    }
    return vis;
  }

  return {
    update(c, q) {
      if (pools.length === 0) return;
      timer -= c.dt;
      const day = isDay(c.hour);
      if (timer <= 0 || Number.isNaN(seed)) {
        timer = REFRESH;
        refresh(c, q, day);
      }
      for (let i = groups.length - 1; i >= 0; i--) {
        const g = groups[i]!;
        g.grow = clamp(g.grow + (g.leaving ? -c.dt : c.dt) / FADE, 0, 1);
        if (g.leaving && g.grow <= 0) {
          free(g);
          groups.splice(i, 1);
          continue;
        }
        run(g, c, day);
      }
      const was = phase;
      phase = escort.step(c.dt, day);
      phaseT = phase === was ? phaseT + c.dt : 0;
      if (phase !== 'away' && !esc) spawnEscort(c, q);
      if (esc && run(esc, c, day) === 0 && phase === 'away') {
        free(esc);
        esc = null;
      }
    },
    forceEscort: () => escort.force(),
    setOrbit(site) {
      orbit = site;
      orbitKey = site ? `orbit:${site.x},${site.z}` : '';
      timer = 0; // re-evaluate at once
    },
    count: () => groups.reduce((n, g) => n + g.birds.length, esc?.birds.length ?? 0),
    clear,
    dispose: clear,
  };
}
