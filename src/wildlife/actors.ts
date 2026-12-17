// The wildlife actors. Positions are WORLD coordinates (doubles); every frame they are written as local = world - origin.
// Calm only: nothing chases or attacks. Models face -Z, so yaw = yawOf(velocity).
import { Matrix4, type Scene } from 'three';
import { markShadow } from '../render/toon.ts';
import { disposeInstance, instantiate, type Instance, type LoadedModel } from '../render/models.ts';
import { waveHeight } from '../ocean/waves.ts';
import {
  TAU,
  clamp,
  fadeOf,
  poseMatrix,
  rand,
  setPose,
  smooth,
  wrapPi,
  yawOf,
  type Actor,
  type Ctx,
  type Pool,
} from './kit.ts';
import { DEEP_DEPTH, MIN_DEPTH, SAFE_DEPTH, newProbe, probe, steerOff, swimmable, wet } from './swim.ts';

export interface Res {
  scene: Scene;
  fish: Pool[];
  dolphin?: LoadedModel;
  stork?: LoadedModel;
  manta?: LoadedModel;
  shark?: LoadedModel;
  whale?: LoadedModel;
}

const _m = new Matrix4();
const kOf = (m: LoadedModel): number =>
  m.scene.getObjectByProperty('isMesh', true)?.matrixWorld.getMaxScaleOnAxis() ?? 1;
const _pr = newProbe(),
  _ahead = newProbe(),
  _v = { x: 0, z: 0 };
const dist = (c: Ctx, x: number, z: number): number => Math.hypot(x - c.bx, z - c.bz);
const pick = <T>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)]!;

/** Skinned/morph instance with its mixer, added to the scene. Outline width is in metres. */
function spawnInst(res: Res, model: LoadedModel, scale: number, outlineM: number, clip?: string): Instance {
  const inst = instantiate(model, { outline: outlineM / (scale * kOf(model)) });
  inst.play(clip);
  markShadow(inst.root);
  inst.root.visible = false;
  res.scene.add(inst.root);
  return inst;
}
const free = (i: Instance): void => disposeInstance(i);

// ───────────────────────── fish ─────────────────────────
const FISH_SCALE = 2.2,
  G = 9.8;
interface Fish {
  slot: number;
  r: number;
  a: number;
  w: number;
  depth: number;
  ph: number;
  jump: number;
  vy: number;
  above: boolean;
}

export function fishSchool(res: Res, c: Ctx, n: number, near: boolean): Actor | null {
  const pool = pick(res.fish);
  const ang = yawOf(c.fx, c.fz) + rand(-1.1, 1.1);
  const d = near ? rand(9, 14) : rand(60, 120);
  let cx = c.bx - Math.sin(ang) * d,
    cz = c.bz - Math.cos(ang) * d,
    hdg = rand(0, TAU);
  if (!swimmable(c, cx, cz, SAFE_DEPTH + 4)) return null; // schools stay over water at least ~9 m deep, with room for their circle
  const fish: Fish[] = [];
  for (let i = 0; i < n; i++) {
    const slot = pool.alloc();
    if (slot < 0) break;
    const w = rand(0.3, 0.55);
    fish.push({
      slot,
      r: rand(2, 6.5),
      a: rand(0, TAU),
      w,
      depth: near ? rand(0.8, 2.4) : rand(1, 4),
      ph: rand(0, TAU),
      jump: -1,
      vy: 0,
      above: false,
    });
  }
  if (fish.length === 0) return null;
  const dir = Math.random() < 0.5 ? 1 : -1;
  for (const f of fish) f.w *= dir;
  let age = 0,
    jumpIn = near ? 3 : rand(6, 16),
    gone = false;
  return {
    kind: 'fish',
    animated: 0,
    update(c) {
      age += c.dt;
      hdg += Math.sin(c.T * 0.13 + fish[0]!.ph) * 0.12 * c.dt;
      // shore: look 12 m ahead and turn out to sea; a school that still ends up in the shallows sinks out of sight
      probe(c, cx - Math.sin(hdg) * 12, cz - Math.cos(hdg) * 12, _pr);
      if (_pr.depth < SAFE_DEPTH + 4) hdg += wrapPi(yawOf(_pr.ax, _pr.az) - hdg) * Math.min(1, c.dt * 1.5);
      cx -= Math.sin(hdg) * 1.1 * c.dt;
      cz -= Math.cos(hdg) * 1.1 * c.dt;
      const bd = dist(c, cx, cz);
      const here = probe(c, cx, cz, _ahead).depth;
      const k = smooth(0, 2.5, age) * smooth(160, 140, bd) * wet(here, MIN_DEPTH - 1, MIN_DEPTH + 3);
      if ((bd > 160 && age > 3) || (here < MIN_DEPTH - 1 && age > 1)) gone = true;
      if ((jumpIn -= c.dt) <= 0) {
        jumpIn = rand(9, 22);
        const f = pick(fish);
        if (f.jump < 0) {
          f.jump = 0;
          f.vy = Math.sqrt(2 * G * (f.depth + rand(0.5, 1.0)));
          f.above = false;
        }
      }
      for (const f of fish) {
        f.a += f.w * c.dt;
        const x = cx + Math.cos(f.a) * f.r,
          z = cz + Math.sin(f.a) * f.r;
        const vx = -Math.sin(f.a) * f.w * f.r + -Math.sin(hdg) * 1.1,
          vz = Math.cos(f.a) * f.w * f.r + -Math.cos(hdg) * 1.1;
        let y = -f.depth + Math.sin(c.T * 0.7 + f.ph) * 0.15,
          pitch = 0;
        if (f.jump >= 0) {
          f.jump += c.dt;
          const t = f.jump,
            sy = waveHeight(x, z, c.T);
          y = -f.depth + f.vy * t - 0.5 * G * t * t;
          pitch = Math.atan2(f.vy - G * t, Math.hypot(vx, vz));
          const above = y > sy;
          if (above && !f.above) {
            c.emit('fishJump', x, sy, z, 0.3);
            c.spray.splash(x, sy, z, 0.5);
          }
          if (!above && f.above) {
            c.emit('splash', x, sy, z, 0.3);
            c.spray.splash(x, sy, z, 0.6);
          }
          f.above = above;
          if (t >= (2 * f.vy) / G) f.jump = -1;
        }
        pool.put(f.slot, poseMatrix(_m, x - c.ox, y, z - c.oz, yawOf(vx, vz), pitch, f.w * 0.25, FISH_SCALE * k), f.ph);
      }
      return !gone;
    },
    dispose() {
      for (const f of fish) pool.free(f.slot);
    },
  };
}

// ───────────────────────── dolphins ─────────────────────────
interface Dolphin {
  inst: Instance;
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  side: number;
  along: number;
  depth: number;
  wait: number;
  arc: number;
  dur: number;
  h: number;
  jumping: boolean;
  above: boolean;
  breathed: boolean;
  bank: number;
}

export function dolphinPod(res: Res, c: Ctx, n: number, near: boolean): Actor | null {
  const model = res.dolphin;
  if (!model) return null;
  const podSide = Math.random() < 0.5 ? -1 : 1;
  const life = rand(40, 90);
  const d = near ? rand(34, 44) : rand(110, 135);
  const sx = c.bx + c.fx * d + c.rx * podSide * (near ? 12 : rand(30, 60)),
    sz = c.bz + c.fz * d + c.rz * podSide * (near ? 12 : rand(30, 60));
  if (!swimmable(c, sx, sz) || !swimmable(c, c.bx, c.bz, MIN_DEPTH + 1)) return null; // no pod where the boat or the spot is shallow
  const dl: Dolphin[] = [];
  for (let i = 0; i < n; i++) {
    const inst = spawnInst(res, model, 1, 0.05);
    dl.push({
      inst,
      x: sx + rand(-6, 6),
      z: sz + rand(-6, 6),
      vx: -c.fx * 3,
      vz: -c.fz * 3,
      yaw: yawOf(-c.fx, -c.fz),
      side: podSide * rand(6, 12),
      along: (i - (n - 1) / 2) * rand(3.5, 6) + rand(-1.5, 1.5),
      depth: -7,
      wait: near ? rand(1, 3) + i * 0.7 : rand(3, 8),
      arc: -1,
      dur: 1,
      h: 1,
      jumping: false,
      above: false,
      breathed: false,
      bank: 0,
    });
  }
  let age = 0,
    leaving = false;
  return {
    kind: 'dolphins',
    animated: n,
    update(c) {
      age += c.dt;
      if (age > life) leaving = true;
      let alive = 0;
      const bv = Math.max(c.speed, 2.5) * 1.08 + 0.8;
      // the boat hugs an island: the pod breaks off (and swims away, out to sea) instead of following it into the shallows
      if (probe(c, c.bx, c.bz, _pr).depth < MIN_DEPTH + 1) leaving = true;
      for (const p of dl) {
        // steer: alongside the boat (a little faster than it), or away when leaving
        let dx: number, dz: number;
        if (leaving) {
          const ax = p.x - c.bx,
            az = p.z - c.bz,
            l = Math.hypot(ax, az) || 1;
          dx = (ax / l) * 6;
          dz = (az / l) * 6;
        } else {
          dx = c.fx * bv + (c.bx + c.fx * p.along + c.rx * p.side - p.x) * 0.45;
          dz = c.fz * bv + (c.bz + c.fz * p.along + c.rz * p.side - p.z) * 0.45;
          // boat stopped: circle it instead of hovering at the side slot
          const still = 1 - smooth(0.3, 1.5, Math.abs(c.speed));
          if (still > 0) {
            const ax = p.x - c.bx,
              az = p.z - c.bz,
              l = Math.hypot(ax, az) || 1,
              pull = (Math.abs(p.side) + 4 - l) * 0.45;
            dx += ((-az / l) * podSide * 3.5 + (ax / l) * pull - dx) * still;
            dz += ((ax / l) * podSide * 3.5 + (az / l) * pull - dz) * still;
          }
        }
        let l = Math.hypot(dx, dz);
        if (l > 11) {
          dx *= 11 / l;
          dz *= 11 / l;
        }
        // shore: judge the water here and ~3 s ahead, whichever is shallower, and steer out to sea
        const here = probe(c, p.x, p.z, _pr).depth,
          ahead = probe(c, p.x + p.vx * 3, p.z + p.vz * 3, _ahead);
        const depthN = Math.min(here, ahead.depth),
          sh = here <= ahead.depth ? _pr : _ahead;
        if (depthN < SAFE_DEPTH + 3) {
          steerOff(depthN, sh.ax, sh.az, dx, dz, MIN_DEPTH, SAFE_DEPTH + 3, 7, _v);
          dx = _v.x;
          dz = _v.z;
          if (here < MIN_DEPTH) leaving = true; // stranded: the whole pod dives away
        }
        const k = Math.min(1, c.dt * 1.2);
        p.vx += (dx - p.vx) * k;
        p.vz += (dz - p.vz) * k;
        p.x += p.vx * c.dt;
        p.z += p.vz * c.dt;
        const hs = Math.hypot(p.vx, p.vz);
        const want = yawOf(p.vx, p.vz),
          dy = wrapPi(want - p.yaw);
        p.yaw += dy * Math.min(1, c.dt * 3);
        p.bank += (clamp(dy * 0.9, -0.5, 0.5) - p.bank) * Math.min(1, c.dt * 4);

        // depth: rise on arrival, sink when leaving; porpoising arcs on top
        const tgt = leaving ? -8 : age < 4 ? -7 + 6.4 * smooth(0, 4, age) : -0.6;
        p.depth += (tgt - p.depth) * Math.min(1, c.dt * (leaving ? 0.8 : 3));
        const sy = waveHeight(p.x, p.z, c.T);
        // never below the seabed: in thin water the dive stops short and the body sinks out of sight (scale) rather than into the sand
        const floor = -here + 0.5;
        let y = Math.max(sy + p.depth, floor),
          vy = 0;
        const gone = wet(here, 1.5, MIN_DEPTH);
        if (here < MIN_DEPTH) p.wait = 3; // no jumping in the shallows
        if (!leaving && age > 4 && p.arc < 0 && (p.wait -= c.dt) <= 0) {
          p.arc = 0;
          p.jumping = Math.random() < 0.6;
          p.dur = p.jumping ? rand(1.1, 1.6) : 1.0;
          p.h = p.jumping ? rand(1.2, 1.9) : 0.4;
          p.above = false;
          p.breathed = false;
        }
        if (p.arc >= 0) {
          p.arc += c.dt;
          const s = p.arc / p.dur;
          if (s >= 1) {
            p.arc = -1;
            p.wait = rand(3, 8);
          } else {
            y += Math.sin(Math.PI * s) * p.h;
            vy = (Math.cos(Math.PI * s) * p.h * Math.PI) / p.dur;
            const rel = y - sy;
            if (p.jumping) {
              if (rel > -0.1 && !p.above) {
                p.above = true;
                c.emit('dolphinJump', p.x, sy, p.z, 1);
                c.spray.splash(p.x, sy, p.z, 1.2);
              }
              if (rel < -0.1 && p.above) {
                p.above = false;
                c.emit('splash', p.x, sy, p.z, 1);
                c.spray.splash(p.x, sy, p.z, 1.6);
              }
            } else if (s > 0.5 && !p.breathed) {
              p.breathed = true;
              c.emit('dolphinBreath', p.x, sy, p.z, 0.6);
              c.spray.splash(p.x, sy, p.z, 0.3);
            }
          }
        }
        const pitch = clamp(Math.atan2(vy, Math.max(hs, 1)), -1.0, 1.0);
        setPose(p.inst.root, p.x - c.ox, y, p.z - c.oz, p.yaw, pitch, p.bank, gone);
        p.inst.mixer?.update(c.dt);
        if (gone > 0 && !(leaving && (p.depth < -6.5 || dist(c, p.x, p.z) > 200))) alive++;
      }
      return alive > 0;
    },
    dispose() {
      for (const p of dl) free(p.inst);
    },
  };
}

// ───────────────────────── stork ─────────────────────────
const STORK_SCALE = 2.4;
export function storkCrossing(res: Res, c: Ctx, near: boolean): Actor | null {
  const model = res.stork;
  if (!model) return null;
  const inst = spawnInst(res, model, STORK_SCALE, 0.03, undefined);
  const hdg = yawOf(c.fx, c.fz) + (Math.random() < 0.5 ? 1 : -1) * rand(0.9, 2.2);
  const dx = -Math.sin(hdg),
    dz = -Math.cos(hdg),
    spd = 10,
    half = near ? 60 : 170;
  const px = c.bx + c.fx * (near ? rand(22, 30) : rand(20, 60)) + c.rx * (near ? rand(-4, 4) : rand(-30, 30)),
    pz = c.bz + c.fz * (near ? rand(22, 30) : rand(20, 60)) + c.rz * (near ? rand(-4, 4) : rand(-30, 30));
  const alt = near ? rand(9, 13) : rand(26, 38);
  const lead = near ? spd * 8 : half; // near (debug): mid-crossing at the 8 s mark, in front of the camera
  let x = px - dx * lead,
    z = pz - dz * lead,
    age = 0;
  const life = (half * 2) / spd;
  return {
    kind: 'stork',
    animated: 1,
    update(c) {
      age += c.dt;
      x += dx * spd * c.dt;
      z += dz * spd * c.dt;
      setPose(
        inst.root,
        x - c.ox,
        alt + Math.sin(age * 0.8) * 1.5,
        z - c.oz,
        hdg,
        0.05,
        Math.sin(age * 0.5) * 0.08,
        STORK_SCALE * fadeOf(age, life, 2, 3),
      );
      inst.mixer?.update(c.dt);
      return age < life;
    },
    dispose() {
      free(inst);
    },
  };
}

// ───────────────────────── manta / shark ─────────────────────────
/** A slow pass under the boat's path: a straight line in world space timed to cross it ~25 s from now. */
export function swimmerPass(res: Res, c: Ctx, which: 'manta' | 'shark', near: boolean): Actor | null {
  const model = res[which];
  if (!model) return null;
  // near (debug): crosses 10-16 m ahead of the boat at the 8 s mark (= after the default ?warm=8 fast-forward)
  const spd = near ? 1.2 : which === 'manta' ? 3.5 : 4.5,
    tHit = near ? 8 : 25,
    ahead = near ? rand(10, 16) : c.speed * tHit;
  const px = c.bx + c.fx * ahead + c.rx * rand(-6, 6) * (near ? 0.3 : 1),
    pz = c.bz + c.fz * ahead + c.rz * rand(-6, 6) * (near ? 0.3 : 1);
  const hdg = yawOf(c.fx, c.fz) + (Math.random() < 0.5 ? 1 : -1) * rand(1.1, 2.0);
  const dx = -Math.sin(hdg),
    dz = -Math.cos(hdg);
  let x = px - dx * spd * tHit,
    z = pz - dz * spd * tHit,
    age = 0,
    yaw = hdg,
    cur = 0;
  if (!swimmable(c, x, z, DEEP_DEPTH) || !swimmable(c, px, pz, DEEP_DEPTH)) return null; // rays and sharks pass only over deep water
  const inst = spawnInst(res, model, 1, 0.05);
  const base = near ? rand(-0.8, -0.6) : which === 'manta' ? rand(-4.5, -3) : rand(-5.5, -3.5),
    ph = rand(0, TAU); // water absorbs fast: forced spawns stay <0.8 m deep (the first absorption band): below that the water washes the silhouette out
  return {
    kind: which,
    animated: 1,
    update(c) {
      age += c.dt;
      x += dx * spd * c.dt;
      z += dz * spd * c.dt;
      const bd = dist(c, x, z),
        shallow = probe(c, x + dx * 25, z + dz * 25, _pr).depth < DEEP_DEPTH, // the water ahead gets shallow: sink away
        ending = age > 100 || (age > tHit + 5 && bd > 150) || shallow;
      yaw += wrapPi(hdg + Math.sin(age * 0.2 + ph) * 0.12 - yaw) * Math.min(1, c.dt);
      const depth = base - (ending ? 10 : 0) + (1 - smooth(0, 6, age)) * -5 + Math.sin(age * 0.35 + ph) * 0.5;
      cur = cur === 0 ? depth : cur + (depth - cur) * Math.min(1, c.dt * (ending ? 0.5 : 2));
      setPose(
        inst.root,
        x - c.ox,
        cur,
        z - c.oz,
        yaw,
        Math.sin(age * 0.35 + ph) * 0.05,
        Math.sin(age * 0.2 + ph) * -0.12,
        1,
      );
      inst.mixer?.update(c.dt);

      return !(ending && cur < base - 6);
    },
    dispose() {
      free(inst);
    },
  };
}

// ───────────────────────── whale ─────────────────────────
type WState = 'cruise' | 'rise' | 'blow' | 'sink' | 'dive';
export function whaleCruise(res: Res, c: Ctx, near: boolean): Actor | null {
  const model = res.whale;
  if (!model) return null;
  const side = Math.random() < 0.5 ? -1 : 1;
  const d = near ? 34 : rand(145, 165),
    lat = near ? 20 : rand(55, 95);
  let x = c.bx + c.fx * d + c.rx * side * lat,
    z = c.bz + c.fz * d + c.rz * side * lat;
  const hdg = yawOf(c.fx, c.fz) - side * rand(0.1, 0.4); // slightly toward the boat's track, same way
  const dx = -Math.sin(hdg),
    dz = -Math.cos(hdg),
    spd = 2.8;
  if (!swimmable(c, x, z, DEEP_DEPTH + 2)) return null;
  const inst = spawnInst(res, model, 1, 0.12);
  inst.mixer!.timeScale = 0.55;
  let yaw = hdg,
    depth = -9,
    vyS = 0,
    pitch = 0,
    bank = 0;
  let st: WState = 'cruise',
    stT = near ? 1.5 : rand(6, 14),
    age = 0,
    song = rand(10, 30),
    sighted = false,
    blows = 0,
    puffT = 0,
    wasSurf = false;
  const surf = (): number => waveHeight(x, z, c.T);
  return {
    kind: 'whale',
    animated: 1,
    update(c) {
      age += c.dt;
      stT -= c.dt;
      x += dx * spd * c.dt;
      z += dz * spd * c.dt;
      yaw += wrapPi(hdg - yaw) * Math.min(1, c.dt);
      const bd = dist(c, x, z);
      let tgt = -4.5,
        rate = 0.5;
      if (age < 8) {
        tgt = -4.5;
        rate = 0.35;
      }
      switch (st) {
        case 'cruise':
          if (stT <= 0) {
            st = 'rise';
            stT = 5;
          }
          break;
        case 'rise':
          tgt = -1.1;
          rate = 0.7;
          if (stT <= 0) {
            st = 'blow';
            stT = rand(6, 9);
            blows = 0;
            puffT = 0.3;
          }
          break;
        case 'blow':
          tgt = -1.0 + Math.sin(age * 0.6) * 0.15;
          rate = 1;
          if ((puffT -= c.dt) <= 0 && blows < 2) {
            blows++;
            puffT = 3.2;
            const sy = surf(),
              bx = x - dx * -3.4,
              bz = z - dz * -3.4; // blowhole ~3.4 m ahead of the centre
            c.emit('whaleBlow', bx, sy + 1.6, bz, 1);
            for (let i = 0; i < 4; i++) c.spray.puff(bx + rand(-0.3, 0.3), sy + 1.7, bz + rand(-0.3, 0.3));
            c.spray.splash(bx, sy + 1.5, bz, 1.5);
          }
          if (stT <= 0) {
            if (Math.random() < 0.3) {
              st = 'dive';
              stT = 12;
            } else {
              st = 'sink';
              stT = 6;
            }
          }
          break;
        case 'sink':
          tgt = -4.5;
          rate = 0.5;
          if (stT <= 0) {
            st = 'cruise';
            stT = rand(14, 28);
          }
          break;
        case 'dive':
          tgt = -10;
          rate = 0.7;
          if (stT <= 0) {
            st = 'cruise';
            stT = rand(14, 28);
          }
          break; // tail-up: the steep descent pitches the nose down
      }
      if ((age > 100 && bd > 230) || probe(c, x + dx * 90, z + dz * 90, _pr).depth < DEEP_DEPTH + 2) tgt = -14; // wandered off, or shallows ahead: sink out
      const nd = depth + (tgt - depth) * Math.min(1, c.dt * rate);
      const vy = c.dt > 0 ? (nd - depth) / c.dt : 0;
      depth = nd;
      vyS += (vy - vyS) * Math.min(1, c.dt * 2);
      pitch += (clamp(Math.atan2(vyS, spd), -0.62, 0.5) - pitch) * Math.min(1, c.dt * 2);
      bank += (Math.sin(age * 0.17) * 0.05 - bank) * Math.min(1, c.dt);
      const sy = surf();
      setPose(inst.root, x - c.ox, sy + depth, z - c.oz, yaw, pitch, bank, 1);
      inst.mixer?.update(c.dt);
      const surfaced = depth > -3 && bd < 200;
      if (surfaced && !wasSurf && st === 'rise') c.spray.splash(x - dx * -2, sy, z - dz * -2, 1.5);
      wasSurf = surfaced;
      if (!sighted && bd < 200 && depth > -7 && age > 1) {
        sighted = true;
        c.emit('whaleSighted', x, sy, z, 1);
      }
      if ((song -= c.dt) <= 0) {
        song = rand(40, 90);
        if (bd < 260) c.emit('whaleSong', x, sy + depth, z, 1);
      }
      return !(depth < -12 && tgt <= -14) && age < 600;
    },
    dispose() {
      free(inst);
    },
  };
}
