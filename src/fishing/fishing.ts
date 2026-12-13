// Fishing, in the world: F casts when the boat is nearly still, a rod with a line and a bobber that rides the waves,
// nibbles dip the bobber, a bite plunges it, one press lands the fish. Leaving (throttle, speed) reels the line in.
// The state machine, species and rolls live in the pure modules next to this one.
import {
  BufferGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Object3D,
  SphereGeometry,
  Vector3,
  type Scene,
} from 'three';
import { boatEntry } from '../boat/catalog.ts';
import type { Input } from '../input.ts';
import { waveHeight } from '../ocean/waves.ts';
import { addOutlined, toonMat } from '../render/toon.ts';
import { el } from '../ui/shell.ts';
import '../ui/prompt.css';
import './fishing.css';
import type { Weather } from '../sky/weather.ts';
import type { NearestIsland } from '../world/state.ts';
import { nearestCity, nearestIsland, type NearestCity } from '../world/query.ts';
import type { ThemeId } from '../world/themes.ts';
import {
  CAST_S,
  castLine,
  makeBite,
  pressBite,
  reelIn,
  stepBite,
  waterType,
  type BiteAssist,
  type BiteEvent,
  type WaterType,
} from './bite.ts';
import { rollSpecies, type RollContext } from './roll.ts';
import { speciesById, type Species } from './species.ts';
import { placeOf } from './text.ts';

export type FishSound = 'cast' | 'plop' | 'reel' | 'splash-small-1' | 'splash-small-2';
export const FISH_SOUNDS: readonly FishSound[] = ['cast', 'plop', 'reel', 'splash-small-1', 'splash-small-2'];

/** A fish on the line, ready for the card. */
export interface Landed {
  species: Species;
  cm: number;
  /** "near Aoba", "on the open sea" */
  place: string;
  hour: number;
  weather: Weather['state'];
}
export interface FishingDeps {
  scene: Scene;
  /** The boat's group: the rod rides on it. */
  boat: Group;
  boatId(): string;
  /** Sound at a LOCAL position. */
  play(sound: FishSound, x: number, y: number, z: number, gain: number): void;
  /** True while sailing with nothing open on top. */
  enabled(): boolean;
  assist(): BiteAssist;
  /** Hour and moon the game shows (a debug ?hour overrides the world clock here). */
  clock: { hour: number; moon: number };
  weather: Weather;
  /** Is this city theme celebrating its festival right now (festival-only fish bite)? */
  festival(theme: ThemeId): boolean;
  /** A short status line ("Something's nibbling…"); null clears it. */
  note(text: string | null, ms?: number): void;
  onLanded(f: Landed): void;
}
export interface Fishing {
  /** A bite is waiting for the press (a tap on the canvas catches it too). */
  readonly biting: boolean;
  /** Per frame, after the boat model is placed; `ox, oz` is the floating origin. */
  update(
    dt: number,
    T: number,
    boat: { x: number; z: number; yaw: number; speed: number },
    input: Input,
    ox: number,
    oz: number,
  ): void;
  /** F, or a tap while biting. */
  press(): void;
  /** The card is done (kept or released): the line is pulled in. */
  finish(): void;
  /** Debug: cast now; 'bite' jumps to a held bite, 'cast' holds the wait. */
  debug(mode: 'cast' | 'bite', boat: { x: number; z: number; yaw: number }): void;
  /** Debug: land this species at once. */
  debugLand(id: string | null): Landed;
}

/** The boat must be slower than this (m/s) to cast, and faster than REEL_SPEED reels the line in. */
export const CAST_SPEED = 1.2,
  REEL_SPEED = 1.8;
const LINE_PTS = 14,
  MAX_LINE = 15,
  REEL_S = 1.0,
  AHEAD = 7,
  SIDE = 4.5,
  SHORE_CLEAR = 8,
  BOBBER_CLEAR = 2;

const _v = new Vector3(),
  _tip = new Vector3();
const nearIsle = {} as NearestIsland;
const nearCity = { id: '', name: '', theme: 'celtic', dist: 0, x: 0, z: 0, radius: 0 } as NearestCity;

export function createFishing(d: FishingDeps): Fishing {
  const b = makeBite();
  const rng = Math.random;
  // --- models -----------------------------------------------------------
  const rod = new Group();
  rod.visible = false;
  const wood = toonMat(0x6b4a2f);
  const shaft = new CylinderGeometry(0.022, 0.05, 2.7, 6).translate(0, 1.35, 0);
  addOutlined(rod, shaft, wood, 0.03);
  addOutlined(
    rod,
    new CylinderGeometry(0.07, 0.07, 0.1, 8).rotateZ(Math.PI / 2).translate(0, 0.35, 0),
    toonMat(0xb8a46a),
    0.02,
  );
  const tipObj = new Object3D();
  tipObj.position.set(0, 2.7, 0);
  rod.add(tipObj);
  d.boat.add(rod);

  const bobber = new Group();
  bobber.visible = false;
  addOutlined(bobber, new SphereGeometry(0.13, 10, 8), toonMat(0xe0453a, { emissive: 0x401410 }), 0.03);
  addOutlined(
    bobber,
    new CylinderGeometry(0.03, 0.03, 0.2, 6).translate(0, 0.2, 0),
    toonMat(0xf3ecd8, { emissive: 0x504c40 }),
    0.02,
  );
  d.scene.add(bobber);

  const lineGeo = new BufferGeometry();
  const posAttr = new Float32BufferAttribute(LINE_PTS * 3, 3); // the attribute owns its array: write through it
  const pos = posAttr.array as Float32Array;
  lineGeo.setAttribute('position', posAttr);
  const line = new Line(lineGeo, new LineBasicMaterial({ color: 0xf1ead6 }));
  line.frustumCulled = false;
  line.visible = false;
  d.scene.add(line);

  // --- state ------------------------------------------------------------
  let bwx = 0,
    bwz = 0, // bobber, world
    fx = 0,
    fy = 0,
    fz = 0, // where the bobber left from (cast) or is pulled in from (reel): fx, fz in WORLD coordinates (the origin can shift), fy local
    showT = 0, // rod raise 0..1
    reelT = -1, // >= 0 while the line comes in
    reelLanded = false,
    pending: Landed | null = null,
    hold: 'cast' | 'bite' | null = null,
    water: WaterType = 'open',
    nibbled = false,
    lastLy = 0; // bobber height for sounds

  const ctx: RollContext = { water: 'open', theme: null, hour: 0, weather: 'clear', moon: 0, festival: false };

  /** Water type, nearby city and the roll context for this spot. */
  function look(x: number, z: number): void {
    const isle = nearestIsland(x, z, nearIsle),
      city = nearestCity(x, z, nearCity, 400);
    water = waterType(isle ? nearIsle.dist : null, city ? nearCity.dist : null, d.weather.mist);
    ctx.water = water;
    ctx.theme = water === 'city' ? (nearCity.theme as ThemeId) : null;
    ctx.festival = ctx.theme !== null && d.festival(ctx.theme);
    ctx.hour = d.clock.hour;
    ctx.weather = d.weather.state;
    ctx.moon = d.clock.moon;
  }
  const landed = (sp: Species, cm: number): Landed => ({
    species: sp,
    cm,
    place: placeOf(water, nearCity.name),
    hour: ctx.hour,
    weather: ctx.weather,
  });

  function startReel(withFish: boolean, ox: number, oz: number, T: number): void {
    reelT = 0;
    reelLanded = withFish;
    fx = bwx;
    fz = bwz;
    fy = waveHeight(bwx, bwz, T);
    d.play('reel', fx - ox, fy, fz - oz, 0.8);
  }

  const lastBoat = { x: 0, z: 0, yaw: 0 };
  /** Throws the line; false (with a note) when the spot is too close to land. */
  function cast(boat: { x: number; z: number; yaw: number }, ox: number, oz: number): boolean {
    const sn = Math.sin(boat.yaw),
      c = Math.cos(boat.yaw);
    bwx = boat.x - sn * AHEAD + c * SIDE;
    bwz = boat.z - c * AHEAD - sn * SIDE;
    if (hold === null && nearestIsland(bwx, bwz, nearIsle) && nearIsle.dist < BOBBER_CLEAR) {
      d.note('The line would land on the shore.', 2200);
      return false;
    }
    look(bwx, bwz);
    castLine(b, { water, hour: ctx.hour, weather: ctx.weather, moon: ctx.moon }, rng);
    if (hold === 'cast') b.wait = 1e9;
    else if (hold === 'bite') b.wait = 0.1;
    if (hold) b.t = CAST_S; // debug: skip the throw
    nibbled = false;
    tipObj.getWorldPosition(_tip);
    fx = _tip.x + ox;
    fy = _tip.y;
    fz = _tip.z + oz;
    d.play('cast', _tip.x, _tip.y, _tip.z, 0.9);
    return true;
  }

  const ev = (e: BiteEvent, ox: number, oz: number, T: number): void => {
    const lx = bwx - ox,
      lz = bwz - oz;
    if (e === 'landed') d.play('plop', lx, lastLy, lz, 0.9);
    else if (e === 'nibble') {
      d.play('plop', lx, lastLy, lz, 0.28);
      if (!nibbled) {
        nibbled = true;
        d.note('Something\u2019s nibbling\u2026', 3500);
      }
    } else if (e === 'bite') {
      d.play('splash-small-1', lx, lastLy, lz, 0.55);
      if (d.assist() !== 'auto') d.note('Now!', 1800);
    } else if (e === 'missed') d.note('It wasn\u2019t hungry. The line stays in.', 3200);
    else if (e === 'caught') land(ox, oz, T);
  };
  function land(ox: number, oz: number, T: number): void {
    look(bwx, bwz); // the conditions now, not when the line was cast
    const r = rollSpecies(ctx, rng);
    pending = landed(r.species, r.cm);
    d.play('splash-small-1', bwx - ox, lastLy, bwz - oz, 0.9);
    startReel(true, ox, oz, T);
    d.note(null);
  }

  const self: Fishing = {
    get biting() {
      return b.state === 'bite';
    },
    press() {
      if (!d.enabled()) return;
      if (b.state === 'bite' && pressBite(b)) {
        land(lastOx, lastOz, lastT);
        return;
      }
      if (reelT >= 0) return;
      if (b.state === 'idle') wantCast = true;
      else if (b.state === 'wait') {
        // reel in by hand: only while waiting (a press during nibbles or after a miss is just an early press)
        reelIn(b);
        startReel(false, lastOx, lastOz, lastT);
        d.note(null);
      }
    },
    finish() {
      reelIn(b);
      pending = null;
      reelT = -1;
      reelLanded = false;
      hold = null;
      bobber.visible = false;
      line.visible = false;
    },
    debug(mode, boat) {
      hold = mode;
      Object.assign(lastBoat, boat);
      wantCast = true;
    },
    debugLand(id) {
      look(lastBoat.x, lastBoat.z);
      const sp = (id ? speciesById(id) : undefined) ?? rollSpecies(ctx, rng).species;
      const l = landed(sp, Math.round((sp.cm[0] + sp.cm[1]) / 2));
      return l;
    },
    update(dt, T, boat, input, ox, oz) {
      paintButton(boat.speed);
      lastOx = ox;
      lastOz = oz;
      lastT = T;
      lastBoat.x = boat.x;
      lastBoat.z = boat.z;
      lastBoat.yaw = boat.yaw;
      if (wantCast) {
        wantCast = false;
        const fast = Math.abs(boat.speed) > CAST_SPEED;
        if (hold === null && fast) d.note('Slow down to fish.', 2200);
        else if (hold === null && nearestIsland(boat.x, boat.z, nearIsle) && nearIsle.dist < SHORE_CLEAR)
          d.note('Too close to the shore.', 2200);
        else cast(boat, ox, oz);
      }
      // leaving reels the line in
      if (
        b.state !== 'idle' &&
        b.state !== 'catch' &&
        hold === null &&
        (input.throttle !== 0 || Math.abs(boat.speed) > REEL_SPEED)
      ) {
        reelIn(b);
        startReel(false, ox, oz, T);
        d.note(null);
      }
      if (hold === 'bite' && b.state === 'bite') b.t = 0; // debug: the bite never runs out
      if (b.state === 'idle' && reelT < 0 && showT <= 0) {
        rod.visible = bobber.visible = line.visible = false;
        return;
      }
      if (b.state !== 'idle' && d.enabled()) ev(stepBite(b, dt, rng, d.assist()), ox, oz, T); // paused or under a card: the fish wait
      // rod: rises as fishing starts, dips with the bobber
      const up = b.state !== 'idle' || reelT >= 0;
      showT = Math.min(1, Math.max(0, showT + (up ? dt * 3 : -dt * 3)));
      rod.visible = showT > 0;
      const g = boatEntry(d.boatId()).gunwale ?? 0.4;
      rod.position.set(0.55, g + 0.1, 0.3);
      rod.rotation.set(0.5 + (1 - showT) * 0.8 + b.dip * 0.12, 0, -0.75 - (1 - showT) * 0.4);
      rod.scale.setScalar(0.4 + 0.6 * showT);
      rod.updateMatrixWorld(true);
      tipObj.getWorldPosition(_tip);

      // taut line: the bobber never strays beyond MAX_LINE from the tip
      const tx = _tip.x + ox,
        tz = _tip.z + oz;
      const dist = Math.hypot(bwx - tx, bwz - tz);
      if (dist > MAX_LINE && b.state !== 'idle') {
        bwx = tx + ((bwx - tx) * MAX_LINE) / dist;
        bwz = tz + ((bwz - tz) * MAX_LINE) / dist;
      }
      // bobber
      let by: number,
        bx = bwx - ox,
        bz = bwz - oz;
      const surf = waveHeight(bwx, bwz, T);
      lastLy = surf;
      let slack = 0.7;
      if (reelT >= 0) {
        reelT += dt;
        const u = Math.min(1, reelT / REEL_S),
          k = u * u * (3 - 2 * u);
        bx = fx - ox + (_tip.x - fx + ox) * k;
        bz = fz - oz + (_tip.z - fz + oz) * k;
        by = fy + (_tip.y - fy) * k + Math.sin(u * Math.PI) * 0.6;
        slack = 0.15;
        if (reelT >= REEL_S) {
          reelT = -1;
          bobber.visible = line.visible = false;
          if (reelLanded && pending) {
            const p = pending;
            pending = null;
            d.onLanded(p);
          }
          return;
        }
      } else if (b.state === 'catch') {
        bobber.visible = line.visible = false; // the card is up: the line is in
        return;
      } else if (b.state === 'cast') {
        const u = Math.min(1, b.t / CAST_S);
        bx = fx - ox + (bwx - fx) * u;
        bz = fz - oz + (bwz - fz) * u;
        by = fy + (surf - fy) * u + Math.sin(u * Math.PI) * 2.4;
        slack = 0.3 * (1 - u) + 0.7 * u;
      } else {
        const nib = b.state === 'nibbles' ? Math.sin(T * 38) * 0.02 * b.dip : 0;
        bx += nib;
        by = surf + 0.03 - b.dip * (b.state === 'bite' ? 0.2 : 0.11);
        slack = b.state === 'bite' ? 0.08 : 0.7;
      }
      bobber.position.set(bx, by, bz);
      bobber.visible = line.visible = true;
      // line: a gentle sag between the tip and the bobber
      const sag = slack * Math.min(1, Math.hypot(bx - _tip.x, bz - _tip.z) / 6 + 0.3);
      for (let i = 0; i < LINE_PTS; i++) {
        const u = i / (LINE_PTS - 1);
        _v.set(
          _tip.x + (bx - _tip.x) * u,
          _tip.y + (by + 0.35 - _tip.y) * u - Math.sin(u * Math.PI) * sag,
          _tip.z + (bz - _tip.z) * u,
        );
        pos[i * 3] = _v.x;
        pos[i * 3 + 1] = _v.y;
        pos[i * 3 + 2] = _v.z;
      }
      posAttr.needsUpdate = true;
    },
  };
  let wantCast = false,
    lastOx = 0,
    lastOz = 0,
    lastT = 0;

  // Touch / mouse: a small button that follows the state (the chase camera already swings back behind the boat after 3 s idle).
  const btn = el('button', 'pr-btn fi-btn');
  btn.type = 'button';
  btn.hidden = true;
  btn.addEventListener('pointerdown', (e) => e.stopPropagation()); // the canvas must not see the tap
  btn.addEventListener('click', () => {
    self.press();
    btn.blur();
  });
  document.body.appendChild(btn);
  let btnText = '';
  function paintButton(speed: number): void {
    let t = '';
    if (d.enabled() && reelT < 0) {
      if (b.state === 'idle' && Math.abs(speed) <= CAST_SPEED) t = 'Cast line';
      else if (b.state === 'bite') t = 'Catch!';
      else if (b.state === 'wait') t = 'Reel in';
    }
    if (t === btnText) return;
    btnText = t;
    btn.hidden = t === '';
    btn.textContent = t;
    btn.setAttribute('aria-label', t ? `${t} (F)` : '');
  }

  // F anywhere while sailing
  addEventListener('keydown', (e) => {
    if (e.code !== 'KeyF' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    self.press();
  });
  return self;
}
