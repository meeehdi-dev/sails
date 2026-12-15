/**
 * The cabin: a cosy low-poly interior drawn over the finished world (own layer and camera, see render/renderer.ts) while the game is paused.
 * Its objects are the menu items (items.ts); the porthole is a hole in the wall, so the live sea, sky and weather show through it.
 * While it is open the world camera slides from the chase view to a window seat beside the hull, so the horizon sits in the porthole.
 *
 * Per frame: `update` (ease, lamp sway, light colours), `blendCamera` (after the chase camera), then the renderer draws the cabin.
 * No allocations in either; raycasting happens only on pointer events.
 */
import {
  BoxGeometry,
  CircleGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  Box3,
  Euler,
  Group,
  MathUtils,
  Mesh,
  Object3D,
  Path,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  type BufferGeometry,
  type CanvasTexture,
  type ShaderMaterial,
} from 'three';
import type { Renderer } from '../render/renderer.ts';
import { CABIN_LAYER } from '../render/toon.ts';
import { chartTexture } from './chart.ts';
import { createPlantView } from './plant.ts';
import { lush } from '../plant/growth.ts';
import type { Garden } from '../plant/garden.ts';
import { speciesById } from '../plant/species.ts';
import { createKit, type Kit, type Planks } from './kit.ts';
import { createToys, TOY_AT } from './toys.ts';
import { createKeepsakes } from './keepsakes.ts';
import type { FoundPoem } from '../poems/poems.ts';
import { boatEntry } from '../boat/catalog.ts';
import type { CabinItems } from './items.ts';
import { G } from '../uniforms.ts';
import './cabin.css';

export type CabinItemId = 'porthole' | 'boat' | 'stampbook' | 'chart' | 'settings' | 'credits' | 'plant' | 'lamp';
/** What each cabin object does when picked. */
export type CabinActions = Record<CabinItemId, () => void> & {
  /** A toy boat was clicked while the picker is open (index into the boat catalog). */
  boatPick: (i: number) => void;
};

export interface Cabin {
  /** Eased 0 (closed) .. 1 (settled). The cabin draws while > 0. */
  readonly k: number;
  readonly interactive: boolean;
  /** The toy boat on the desk: the catalog boat `id` (and the list's "Your boat" label). */
  setBoat(id: string): void;
  /** The boat picker: the camera comes in on the toy shelf with boat `i` in the middle; null puts it away. */
  viewBoat(i: number | null): void;
  /** The plant view: the camera comes in on the sill pot (true) or goes back to the room (false). */
  focusPlant(on: boolean): void;
  /** The keepsake shelf: one trinket per found poem (the most recent fit). Cheap when unchanged. */
  setKeepsakes(found: readonly FoundPoem[]): void;
  /** Jump to fully open (the title: the cabin is already there when the loading screen goes away). */
  settle(): void;
  /** `open`: the pause menu is up. `roll` is the boat's roll (the room leans with it a little). */
  /** `active`: the cabin list is the top layer (no dialog, settings, picker or panel over it); only then is the room hoverable. */
  update(dt: number, open: boolean, T: number, roll: number, active: boolean, lampOn: boolean): void;
  /** After the chase camera: slides `camera` toward the porthole view by `k`. `hull` is the boat group (its matrix places the view). */
  blendCamera(camera: PerspectiveCamera, hull: Object3D, roll: number): void;
  /** Muffled-roof amount 0..1 for the rain audio. */
  readonly roof: number;
  dispose(): void;
}

const ROOM = { x: 2.6, floor: -1.4, ceil: 1.5, back: -1.6, front: 2.4 };
const PORT = { x: 0.4, y: 0.4, r: 0.55 };
const DESK_TOP = -0.6;
const EASE_S = 1.15;
/** Where the world camera sits in boat space (outboard on the port side, above the deck) and how far it looks up. */
const SEAT: readonly [number, number, number] = [-2.3, 1.2, 0.2];
const SEAT_LOOK_Y = -0.2;
const BRASS = 0xd9a441,
  INK = 0x2a1d17;

const _p = new Vector3(),
  _d = new Vector3(),
  _q = new Quaternion(),
  _box = new Box3(),
  _ndc = new Vector2(),
  _c = new Vector3();
const _pose = new Object3D();
const _e = new Euler();
const SWAY_PIVOT = new Vector3(0, -0.2, ROOM.back);

export function createCabin(r: Renderer, items: CabinItems, act: CabinActions, garden: Garden, instant = false): Cabin {
  const kit: Kit = createKit();
  const toys = createToys(kit, DESK_TOP);
  const root = new Group();
  root.visible = false;
  r.scene.add(root);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const cam = r.cabinCam;
  const textures: CanvasTexture[] = [];

  const mats = {
    wall: kit.mat(0xc08a52, { planks: pl([0, 1, 0], 0.3, [1, 0, 0], 1.5) }),
    floor: kit.mat(0x80522f, { planks: pl([1, 0, 0], 0.34, [0, 0, 1], 1.8) }),
    ceil: kit.mat(0x9b6a3e, { planks: pl([1, 0, 0], 0.3, [0, 0, 1], 1.6) }),
    beam: kit.mat(0x5c3a22),
    desk: kit.mat(0xa3723f, { planks: pl([0, 0, 1], 0.26, [1, 0, 0], 1.3) }),
    cabinet: kit.mat(0x7d5230),
    drawer: kit.mat(0x9a6a3c, { planks: pl([0, 1, 0], 0.12, [1, 0, 0], 1) }),
    brass: kit.mat(BRASS, { emissive: 0x2a1c05 }),
    dark: kit.mat(INK),
    cream: kit.mat(0xefe0b8),
    paper: kit.mat(0xf3e8c8),
    indigo: kit.mat(0x2b3a7a),
    red: kit.mat(0xb23a2e),
    clay: kit.mat(0xc4673d),
    soil: kit.mat(0x3b2616),
    radio: kit.mat(0x7a4a2c),
    cloth: kit.mat(0xd8b87a),
    amberLit: kit.mat(0xffc66b, { emissive: 0xffa640 }),
    bulb: kit.mat(0xffc66b, { emissive: 0xffa640 }),
    white: kit.mat(0xece6d6),
  };
  const glassPort = kit.glass(0xbfe2f2, 0.035),
    glowMat = kit.glow();

  /** A mesh at (x, y, z) with optional rotation, in `parent`. */
  function put(
    parent: Object3D,
    geo: BufferGeometry,
    m: ShaderMaterial,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    ink = 0.008,
  ): Mesh {
    const mesh = kit.part(parent, geo, m, ink);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    return mesh;
  }
  const box = (w: number, h: number, d: number): BoxGeometry => new BoxGeometry(w, h, d);
  const group = (parent: Object3D, name: string): Group => {
    const g = new Group();
    g.name = name;
    parent.add(g);
    return g;
  };
  function pl(
    across: [number, number, number],
    width: number,
    along: [number, number, number],
    length: number,
  ): Planks {
    return { across, width, along, length };
  }

  // --- shell of the room -------------------------------------------------------------------------------------
  const W = ROOM.x,
    wallH = ROOM.ceil - ROOM.floor,
    midY = (ROOM.ceil + ROOM.floor) / 2,
    D = ROOM.front - ROOM.back,
    midZ = (ROOM.front + ROOM.back) / 2;
  {
    // back wall with the porthole cut out: the world shows through the hole
    const s = new Shape();
    s.moveTo(-W, ROOM.floor);
    s.lineTo(W, ROOM.floor);
    s.lineTo(W, ROOM.ceil);
    s.lineTo(-W, ROOM.ceil);
    s.closePath();
    const hole = new Path();
    hole.absarc(PORT.x, PORT.y, PORT.r, 0, Math.PI * 2, true);
    s.holes.push(hole);
    put(root, new ShapeGeometry(s, 32), mats.wall, 0, 0, ROOM.back, 0, 0, 0, 0);
    put(root, box(2 * W, 0.1, D), mats.floor, 0, ROOM.floor - 0.05, midZ, 0, 0, 0, 0);
    put(root, box(2 * W, 0.1, D), mats.ceil, 0, ROOM.ceil + 0.05, midZ, 0, 0, 0, 0);
    for (const sx of [-1, 1]) put(root, box(0.1, wallH, D), mats.wall, sx * (W + 0.05), midY, midZ, 0, 0, 0, 0);
    for (const z of [-0.9, 0.5, 1.9])
      put(root, box(2 * W, 0.16, 0.2), mats.beam, 0, ROOM.ceil - 0.08, z, 0, 0, 0, 0.006);
    // baseboard and a rail along the wall: the two lines that make the planks read as a ship's room
    put(root, box(2 * W, 0.12, 0.06), mats.beam, 0, ROOM.floor + 0.06, ROOM.back + 0.03, 0, 0, 0, 0.005);
    // (in two pieces: the porthole opening and its brass ring interrupt the wall at this height)
    const gap = PORT.r + 0.14;
    for (const [x0, x1] of [
      [-W, PORT.x - gap],
      [PORT.x + gap, W],
    ] as const)
      put(root, box(x1 - x0, 0.06, 0.07), mats.beam, (x0 + x1) / 2, 0.0, ROOM.back + 0.035, 0, 0, 0, 0.005);
  }

  // --- porthole (item: resume) ------------------------------------------------------------------------------
  const porthole = group(root, 'porthole');
  {
    const z = ROOM.back;
    put(porthole, new TorusGeometry(PORT.r + 0.04, 0.075, 6, 28), mats.brass, PORT.x, PORT.y, z + 0.04, 0, 0, 0, 0.007);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.15;
      const rr = PORT.r + 0.04;
      put(
        porthole,
        new CylinderGeometry(0.03, 0.03, 0.05, 6),
        mats.brass,
        PORT.x + Math.cos(a) * rr,
        PORT.y + Math.sin(a) * rr,
        z + 0.1,
        Math.PI / 2,
        0,
        0,
        0.004,
      );
    }
    // the thick wall around the opening
    put(
      porthole,
      new CylinderGeometry(PORT.r + 0.005, PORT.r + 0.005, 0.2, 28, 1, true),
      mats.beam,
      PORT.x,
      PORT.y,
      z - 0.08,
      Math.PI / 2,
      0,
      0,
      0,
    );
    const g = put(porthole, new CircleGeometry(PORT.r + 0.01, 28), glassPort, PORT.x, PORT.y, z + 0.015, 0, 0, 0, 0);
    g.renderOrder = 5;
  }

  // sill + plant pot (item: plant)
  let plantAt: [number, number, number] = [0, 0, 0];
  const plant = group(root, 'plant');
  {
    const sy = PORT.y - PORT.r + 0.02;
    put(root, box(1.25, 0.07, 0.34), mats.desk, PORT.x, sy - 0.035, ROOM.back + 0.17, 0, 0, 0, 0.007);
    const px = PORT.x - 0.3;
    put(plant, new CylinderGeometry(0.115, 0.082, 0.17, 8), mats.clay, px, sy + 0.085, ROOM.back + 0.2);
    put(plant, new CylinderGeometry(0.128, 0.128, 0.035, 8), mats.clay, px, sy + 0.16, ROOM.back + 0.2);
    put(plant, new CylinderGeometry(0.1, 0.1, 0.02, 8), mats.soil, px, sy + 0.165, ROOM.back + 0.2, 0, 0, 0, 0);
    plantAt = [px, sy + 0.175, ROOM.back + 0.2];
  }
  const plantView = createPlantView(kit, plant, plantAt, reduced);
  const syncPlant = (): void => {
    const p = garden.pot;
    plantView.sync(speciesById(p.species), p.stage, lush(p));
    plant.traverse((o) => o.layers.set(CABIN_LAYER));
  };
  garden.onChange((w) => {
    if (!root.visible) return;
    syncPlant();
    if (w) plantView.sparkle();
  });

  // --- desk ------------------------------------------------------------------
  {
    const deskZ0 = ROOM.back,
      deskD = 1.2,
      fz = deskZ0 + deskD;
    put(root, box(2 * W, 0.09, deskD), mats.desk, 0, DESK_TOP - 0.045, deskZ0 + deskD / 2, 0, 0, 0, 0.007);
    put(
      root,
      box(2 * W - 0.1, DESK_TOP - ROOM.floor - 0.09, deskD - 0.1),
      mats.cabinet,
      0,
      (DESK_TOP - 0.09 + ROOM.floor) / 2,
      deskZ0 + (deskD - 0.1) / 2,
      0,
      0,
      0,
      0.006,
    );
    const fy = DESK_TOP - 0.34;
    // closed drawers and cupboard doors on the front, with brass knobs
    for (const x of [-1.75, -0.45, 0.65, 1.75]) {
      put(root, box(0.95, 0.46, 0.04), mats.drawer, x, fy, fz - 0.03, 0, 0, 0, 0.006);
      put(root, new SphereGeometry(0.035, 6, 4), mats.brass, x, fy, fz, 0, 0, 0, 0.004);
    }
  }

  // --- things on the desk ------------------------------------------------------------------------------------
  const stampbook = group(root, 'stampbook');
  {
    const y = DESK_TOP;
    const b = group(stampbook, 'book');
    b.position.set(-0.75, y, -1.0);
    b.rotation.y = 0.32;
    put(b, box(0.52, 0.06, 0.38), mats.indigo, 0, 0.03, 0);
    put(b, box(0.47, 0.044, 0.35), mats.paper, 0.015, 0.032, 0.0, 0, 0, 0, 0.003);
    put(b, box(0.5, 0.012, 0.36), mats.indigo, 0, 0.066, 0, 0, 0, 0, 0.004);
    put(b, box(0.1, 0.014, 0.1), mats.red, 0.1, 0.075, 0.03, 0, 0.2, 0, 0);
    put(b, box(0.035, 0.016, 0.34), mats.cream, -0.2, 0.074, 0, 0, 0, 0, 0);
    put(b, box(0.03, 0.01, 0.1), mats.red, 0.255, 0.04, 0.2, 0, 0, 0.2, 0);
  }
  const knick = group(root, 'knickknacks');
  {
    const y = DESK_TOP;
    // a mug and a candle-less compass, just for life on the desk
    put(knick, new CylinderGeometry(0.065, 0.055, 0.12, 8), mats.white, -1.45, y + 0.06, -1.2);
    put(knick, new TorusGeometry(0.035, 0.012, 4, 8), mats.white, -1.38, y + 0.065, -1.2, 0, 0, 0, 0.003);
    put(knick, new CylinderGeometry(0.055, 0.055, 0.01, 8), mats.dark, -1.45, y + 0.118, -1.2, 0, 0, 0, 0);
    put(knick, new CylinderGeometry(0.1, 0.1, 0.03, 12), mats.brass, -0.1, y + 0.015, -0.95);
    put(knick, new CylinderGeometry(0.075, 0.075, 0.034, 12), mats.cream, -0.1, y + 0.018, -0.95, 0, 0, 0, 0);
    put(knick, box(0.012, 0.012, 0.12), mats.red, -0.1, y + 0.04, -0.95, 0, 0.7, 0, 0);
  }

  root.add(toys.group);

  // keepsake shelf on the back wall, right of the porthole above the radio (not an item: decoration)
  const keepsakes = createKeepsakes(kit, 1.8, 0.3, ROOM.back);
  root.add(keepsakes.group);

  // --- radio (item: settings & audio) ------------------------------------------------------------------------
  const radio = group(root, 'radio');
  {
    const x = 1.75,
      y = DESK_TOP,
      z = -1.15;
    put(radio, box(0.7, 0.36, 0.28), mats.radio, x, y + 0.18, z, 0, -0.18, 0);
    const f = group(radio, 'face');
    f.position.set(x, y + 0.18, z);
    f.rotation.y = -0.18;
    put(f, new CylinderGeometry(0.115, 0.115, 0.02, 14), mats.cloth, -0.16, 0, 0.145, Math.PI / 2, 0, 0, 0.004);
    for (let i = -1; i <= 1; i++) put(f, box(0.2, 0.012, 0.012), mats.dark, -0.16, i * 0.05, 0.158, 0, 0, 0, 0);
    put(f, box(0.2, 0.09, 0.02), mats.amberLit, 0.15, 0.07, 0.145, 0, 0, 0, 0.004);
    put(f, box(0.012, 0.09, 0.012), mats.red, 0.17, 0.07, 0.158, 0, 0, 0, 0);
    for (const kx of [0.08, 0.2])
      put(f, new CylinderGeometry(0.04, 0.04, 0.04, 8), mats.brass, kx, -0.08, 0.15, Math.PI / 2, 0, 0, 0.004);
    put(radio, new CylinderGeometry(0.006, 0.006, 0.5, 4), mats.brass, x + 0.28, y + 0.55, z - 0.06, 0, 0, -0.35, 0);
  }

  // While the boat picker is open the desk is cleared: these sink into the desk (hidden by its top) so the line-up reads clean.
  const tidy: { o: Object3D; y: number }[] = [stampbook, radio, knick].map((o) => ({ o, y: o.position.y }));

  // --- wall chart (item: map) --------------------------------------------------------------------------------
  const chart = group(root, 'chart');
  {
    const x = -1.55,
      y = 0.62,
      z = ROOM.back;
    const tex = chartTexture();
    textures.push(tex);
    const m = kit.mat(0xffffff, { map: tex });
    chart.position.set(x, y, z + 0.04);
    chart.rotation.z = 0.025;
    put(chart, new PlaneGeometry(1.1, 0.76), m, 0, 0, 0.01, 0, 0, 0, 0);
    for (const [fx, fy, fw, fh] of [
      [0, 0.4, 1.22, 0.07],
      [0, -0.4, 1.22, 0.07],
      [-0.58, 0, 0.07, 0.86],
      [0.58, 0, 0.07, 0.86],
    ] as const)
      put(chart, box(fw, fh, 0.05), mats.beam, fx, fy, 0, 0, 0, 0, 0.006);
    for (const px of [-0.52, 0.52])
      put(chart, new SphereGeometry(0.022, 5, 4), mats.brass, px, 0.4, 0.04, 0, 0, 0, 0.003);
  }

  // --- credits frame (item) ----------------------------------------------------------------------------------
  const frame = group(root, 'credits');
  {
    frame.position.set(1.3, 0.98, ROOM.back + 0.035);
    frame.rotation.z = -0.05;
    put(frame, box(0.4, 0.5, 0.045), mats.beam, 0, 0, 0, 0, 0, 0, 0.006);
    put(frame, box(0.3, 0.4, 0.02), mats.paper, 0, 0, 0.02, 0, 0, 0, 0.003);
    put(frame, new CylinderGeometry(0.075, 0.075, 0.01, 10), mats.red, 0, 0.03, 0.035, Math.PI / 2, 0, 0, 0);
    for (const ly of [-0.1, -0.14, -0.18]) put(frame, box(0.19, 0.012, 0.005), mats.dark, 0, ly, 0.035, 0, 0, 0, 0);
  }

  // --- hanging lamp ------------------------------------------------------------------------------------------
  const lampPivot = new Vector3(-0.62, ROOM.ceil - 0.05, -0.15);
  const LAMP_LEN = 0.62;
  const lamp = group(root, 'lamp');
  lamp.position.copy(lampPivot);
  const glow = new Mesh(new PlaneGeometry(1.25, 1.25), glowMat);
  glow.raycast = () => {};
  glow.renderOrder = 4;
  root.add(glow);
  {
    put(lamp, new CylinderGeometry(0.01, 0.01, LAMP_LEN - 0.2, 4), mats.dark, 0, -(LAMP_LEN - 0.2) / 2, 0, 0, 0, 0, 0);
    put(lamp, new CylinderGeometry(0.06, 0.1, 0.1, 8), mats.brass, 0, -LAMP_LEN + 0.14, 0, 0, 0, 0, 0.006);
    put(lamp, new IcosahedronGeometry(0.11, 1), mats.bulb, 0, -LAMP_LEN + 0.02, 0, 0, 0, 0, 0.006);
    put(lamp, new CylinderGeometry(0.095, 0.07, 0.03, 8), mats.brass, 0, -LAMP_LEN - 0.1, 0, 0, 0, 0, 0.004);
  }

  root.traverse((o) => o.layers.set(CABIN_LAYER));
  r.cabinCam.layers.set(CABIN_LAYER);

  // --- registry ----------------------------------------------------------------------------------------------
  const reg: [CabinItemId, string, Parameters<typeof items.add>[0]['icon'], Object3D, boolean][] = [
    ['porthole', 'Resume sailing', 'play', porthole, false],
    ['boat', 'Your boat', 'sail', toys.group, false],
    ['stampbook', 'Stampbook', 'book', stampbook, false],
    ['plant', 'Plant', 'plant', plant, false],
    ['lamp', 'Lamp', 'lamp', lamp, false],
    ['chart', 'Map', 'map', chart, false],
    ['settings', 'Settings', 'settings', radio, false],
    ['credits', 'Credits', 'credits', frame, false],
  ];
  let lampState = true; // last lampOn passed to update(), for the menu's aria-pressed
  for (const [id, label, icon, mesh, soon] of reg)
    items.add({
      id,
      label,
      icon,
      mesh,
      soon,
      open: () => act[id](),
      ...(id === 'lamp' ? { pressed: () => lampState } : {}),
    });

  // --- hover label + vignette (DOM) --------------------------------------------------------------------------
  const vignette = document.createElement('div');
  vignette.className = 'cb-vig';
  const label = document.createElement('div');
  label.className = 'cb-tag';
  label.setAttribute('aria-hidden', 'true'); // the DOM list menu is the accessible path
  document.body.append(vignette, label);

  let k = 0,
    want = false,
    swing = 0,
    lampLvl = 1, // eased 0 (off) .. 1 (on)
    vigOn = false,
    gone = false,
    shown: Object3D | null = null,
    interactive = false;
  const ray = new Raycaster();
  ray.layers.set(CABIN_LAYER);

  function placeLabel(): void {
    const it = items.hovered === null ? null : items.get(items.hovered);
    if (!it || !interactive) {
      label.classList.remove('on');
      return;
    }
    _box.setFromObject(it.mesh);
    if (_box.isEmpty()) return label.classList.remove('on'); // the toy's model has not loaded yet
    _box.getCenter(_c);
    _c.y = _box.max.y + 0.06;
    _c.project(cam);
    label.textContent = it.soon ? `${it.label} · soon` : it.label;
    const half = label.offsetWidth / 2 + 12; // keep the tag on screen (the room is shifted right, the radio sits near the edge)
    const x = Math.min(Math.max(((_c.x + 1) / 2) * innerWidth, half), innerWidth - half);
    label.style.transform = `translate(-50%,-100%) translate(${x}px,${((1 - _c.y) / 2) * innerHeight}px)`;
    label.classList.add('on');
  }
  const offHover = items.onHover((id) => {
    if (shown) kit.highlight(shown, 0);
    shown = id === null ? null : (items.get(id)?.mesh ?? null);
    if (shown) kit.highlight(shown, 1);
    placeLabel();
  });

  const canvas = r.gl.domElement;
  let pickedToy = -1,
    plantWant = false,
    plantK = 0;
  function pick(e: PointerEvent | MouseEvent): string | null {
    pickedToy = -1;
    if (!interactive) return null;
    _ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    ray.setFromCamera(_ndc, cam);
    if (toys.picking) {
      pickedToy = toys.pick(ray); // the picker: only the toys answer
      return null;
    }
    const hits = ray.intersectObjects(pickable(), true),
      hit = hits[0];
    if (!hit) return null;
    for (const it of items.list()) {
      for (let o: Object3D | null = hit.object; o; o = o.parent) if (o === it.mesh) return it.id;
    }
    return null;
  }
  let _pickable: Object3D[] = [];
  const refresh = (): void => void (_pickable = items.list().map((i) => i.mesh));
  const pickable = (): Object3D[] => _pickable;
  const offChange = items.onChange(refresh);
  refresh();
  const onMove = (e: PointerEvent): void => {
    const id = pick(e);
    items.hover(id);
    canvas.style.cursor = id || pickedToy >= 0 ? 'pointer' : '';
  };
  const onClick = (e: MouseEvent): void => {
    const id = pick(e);
    if (pickedToy >= 0) act.boatPick(pickedToy);
    else if (id) items.open(id);
  };
  // A focused list button keeps its highlight when the pointer leaves the canvas.
  const onLeave = (): void => {
    if (!document.activeElement?.closest('.sh-menu')) items.hover(null);
  };
  const onResize = (): void => placeLabel();
  addEventListener('resize', onResize);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('click', onClick);
  canvas.addEventListener('pointerleave', onLeave);

  // --- per frame ---------------------------------------------------------------------------------------------
  let rollNow = 0;
  const api: Cabin = {
    setBoat(id) {
      toys.setCurrent(id);
      items.relabel('boat', `Your boat: ${boatEntry(id).name}`);
    },
    viewBoat(i) {
      toys.focus(i);
      items.hover(null);
    },
    focusPlant(on) {
      plantWant = on;
      items.hover(null);
    },
    settle() {
      k = 1;
    },
    get k() {
      return k;
    },
    setKeepsakes: (found) => keepsakes.set(found),
    get interactive() {
      return interactive;
    },
    get roof() {
      return k;
    },
    update(dt, open, T, roll, active, lampOn) {
      want = open;
      const target = want ? 1 : 0;
      if (reduced.matches || instant) k = target;
      else k += Math.sign(target - k) * Math.min(Math.abs(target - k), dt / EASE_S);
      const e = k * k * (3 - 2 * k);
      const vis = k > 0;
      if (vis && !root.visible) {
        syncPlant();
      }
      root.visible = vis;
      const vOn = want && k > 0.2;
      if (vOn !== vigOn) {
        vigOn = vOn;
        vignette.classList.toggle('on', vOn);
      }
      const was = interactive;
      interactive = want && active && k > 0.9;
      if (was !== interactive) {
        if (!interactive) {
          items.hover(null);
          canvas.style.cursor = '';
        }
        placeLabel();
      }
      if (!vis) return;
      toys.update(Math.min(dt, 0.05), reduced.matches || instant);
      plantK +=
        Math.sign((plantWant ? 1 : 0) - plantK) *
        Math.min(Math.abs((plantWant ? 1 : 0) - plantK), reduced.matches || instant ? 1 : dt / 0.6);
      const tk = toys.k * toys.k * (3 - 2 * toys.k);
      for (const t of tidy) {
        t.o.position.y = t.y - tk * 0.8;
        t.o.visible = tk < 0.99;
      }
      plantView.update(Math.min(dt, 0.05), T);
      rollNow = roll * 0.3;
      kit.shared.uAlpha.value = MathUtils.smoothstep(k, 0, 0.7);
      // lamp sway
      const sw = reduced.matches ? 0 : Math.sin(T * 0.9) * 0.045 + Math.sin(T * 1.7 + 1) * 0.015 - roll * 0.4;
      swing += (sw - swing) * Math.min(1, dt * 5); // low-pass: the light never jerks with the boat's roll
      lamp.rotation.z = swing;
      lampState = lampOn;
      lampLvl += ((lampOn ? 1 : 0) - lampLvl) * Math.min(1, dt * 7);
      kit.shared.uLamp.value.set(
        lampPivot.x + Math.sin(swing) * (LAMP_LEN - 0.02),
        lampPivot.y - Math.cos(swing) * (LAMP_LEN - 0.02),
        lampPivot.z,
      );
      const fl = (1 + 0.02 * Math.sin(T * 3.1) + 0.012 * Math.sin(T * 5.3 + 2)) * lampLvl;
      const sunUp = Math.min(1, G.uSunCol.value.g * 1.6); // by day the lamp is a little weaker, so the room is less orange
      const lampK = fl * (1 - 0.3 * sunUp);
      kit.shared.uLampCol.value.setRGB(lampK, 0.68 * lampK, 0.36 * lampK);
      mats.bulb.uniforms['uEmissive']!.value.setRGB(1, 0.65, 0.25).multiplyScalar(0.15 + 0.85 * lampLvl);
      glow.visible = lampLvl > 0.01;
      glow.position.copy(kit.shared.uLamp.value);
      glow.quaternion.copy(cam.quaternion);
      glowMat.uniforms['uGlow']!.value = fl;
      // light: the sky's ambient, plus the sun's or the moon's light coming through the porthole
      const a = G.uAmbient.value;
      const lo = 0.05 * (1 - lampLvl); // lamp off: a little more fill, so the room stays readable by the porthole light
      kit.shared.uAmb.value.setRGB(0.06 + lo + a.r * 0.75, 0.05 + lo + a.g * 0.7, 0.07 + lo * 1.2 + a.b * 0.7);
      const s = G.uSunCol.value,
        m = G.uMoonCol.value,
        z = G.uZenith.value;
      const dr = s.r * 0.6 + m.r * 0.9 + z.r * 0.12,
        dg = s.g * 0.6 + m.g * 0.9 + z.g * 0.12,
        db = s.b * 0.6 + m.b * 0.9 + z.b * 0.12,
        lum = 0.3 * dr + 0.55 * dg + 0.15 * db;
      kit.shared.uDayCol.value.setRGB(dr + (lum - dr) * 0.35, dg + (lum - dg) * 0.35, db + (lum - db) * 0.35); // daylight pulled toward neutral
      kit.shared.uPool.value.set(PORT.x + 0.1, ROOM.back + 1.0, 0.9, 0.55);
      // the camera: a fixed pose; opening is a pure zoom (no parallax, so walls, desk and floor move as one rigid picture)
      const aspect = cam.aspect,
        half = Math.tan((cam.fov * Math.PI) / 360),
        dist = Math.max(4.0, (3.05 / (half * Math.min(aspect, 1.78))) * 1.0);
      // the boat picker: in close on the toy shelf (the view offset that leaves room for the list is undone, so it sits centred)
      const pk = toys.k * toys.k * (3 - 2 * toys.k),
        pd = Math.min(3.4, Math.max(1.4, 2.0 / (half * Math.min(aspect, 1.78)))),
        shift = cam.view?.enabled ? 0.2 * half * Math.min(aspect, 1.78) * pd : 0;
      // the plant view: in close on the sill pot, centred (the same view-offset undo as the shelf)
      const fk = plantK * plantK * (3 - 2 * plantK),
        fd = Math.min(2.4, Math.max(1.0, 1.3 / (half * Math.min(aspect, 1.78)))),
        fs = cam.view?.enabled ? 0.2 * half * Math.min(aspect, 1.78) * fd : 0;
      cam.position.set(
        MathUtils.lerp(MathUtils.lerp(0, TOY_AT.x + shift, pk), plantAt[0] + fs, fk),
        MathUtils.lerp(MathUtils.lerp(0.5, DESK_TOP + 0.5, pk), plantAt[1] + 0.25, fk),
        MathUtils.lerp(MathUtils.lerp(ROOM.back + dist, TOY_AT.z + pd, pk), plantAt[2] + fd, fk),
      );
      cam.lookAt(
        MathUtils.lerp(MathUtils.lerp(0, TOY_AT.x + shift, pk), plantAt[0] + fs, fk),
        MathUtils.lerp(MathUtils.lerp(-0.1, DESK_TOP + 0.17, pk), plantAt[1] + 0.22, fk),
        MathUtils.lerp(MathUtils.lerp(ROOM.back, TOY_AT.z, pk), plantAt[2], fk),
      );
      // ship motion: the whole room rolls, pitches and heaves as ONE rigid body. Moving the camera the opposite way gives that picture
      // while room space stays fixed (planks and lights are computed in it); only the lamp swings relative to the room.
      const calm = reduced.matches ? 0 : 1;
      _e.set(calm * 0.004 * Math.sin(T * 0.55 + 1), 0, rollNow * 0.4 + calm * 0.006 * Math.sin(T * 0.7));
      _q.setFromEuler(_e).invert();
      _p.copy(cam.position).sub(SWAY_PIVOT).applyQuaternion(_q).add(SWAY_PIVOT);
      _p.y -= calm * 0.008 * Math.sin(T * 1.1 + 0.5);
      cam.position.copy(_p);
      cam.quaternion.premultiply(_q);
      cam.updateMatrixWorld();
      const zoom = MathUtils.lerp(dist / (dist + 1.2), 1, e);
      if (cam.zoom !== zoom) {
        cam.zoom = zoom;
        cam.updateProjectionMatrix();
      }
    },
    blendCamera(camera, hull, roll) {
      if (k <= 0) return;
      const e = k * k * (3 - 2 * k);
      // the seat: outboard of the port rail, a little above the water, looking out to port: sea up to the horizon, sky above
      hull.updateMatrixWorld();
      _p.set(SEAT[0], SEAT[1], SEAT[2]).applyMatrix4(hull.matrixWorld);
      _d.set(-1, SEAT_LOOK_Y, 0).transformDirection(hull.matrixWorld);
      _pose.position.copy(_p);
      _pose.lookAt(_p.x - _d.x, _p.y - _d.y, _p.z - _d.z); // (a plain Object3D aims +z at its target; the view looks along -z)
      _pose.rotateZ(roll * 0.3);
      camera.position.lerp(_pose.position, e);
      _q.copy(_pose.quaternion);
      camera.quaternion.slerp(_q, e);
    },
    dispose() {
      if (gone) return;
      gone = true;
      offHover();
      offChange();
      removeEventListener('resize', onResize);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.style.cursor = '';
      vignette.remove();
      label.remove();
      root.removeFromParent();
      root.traverse((o) => {
        if (o instanceof Mesh) o.geometry.dispose();
      });
      toys.dispose();
      keepsakes.dispose();
      plantView.dispose();
      kit.dispose();
      for (const t of textures) t.dispose();
    },
  };
  return api;
}
