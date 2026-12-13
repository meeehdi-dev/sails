// Cairns: one stone pile beside each city's dock. Stones are instanced low-poly cel meshes (+ inverted-hull outline), laid out by
// stack.ts from (cairn id, index) alone, so any number of stones cost the same few draw calls. Far away the pile is one lathe
// silhouette. You add a stone from the dock prompt (never two in a row); press C or tap the pile to focus it: the camera climbs from
// the bottom stone to the top, and hovering or tapping a stone names who placed it and when.
import {
  BufferGeometry,
  Color,
  DodecahedronGeometry,
  Euler,
  Group,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  Quaternion,
  ShaderMaterial,
  Vector2,
  Vector3,
  type Scene,
} from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AudioEngine } from '../audio/engine.ts';
import { SHADOW_LAYER, addOutlined, flat, outlineMat, toonMat } from '../render/toon.ts';
import { dockTip, DOCK_RANGE, DOCK_SPEED } from '../requests/dock.ts';
import { el } from '../ui/shell.ts';
import { hash3 } from '../world/rng.ts';
import type { NearestCity } from '../world/query.ts';
import type { ThemeId } from '../world/themes.ts';
import { WORLD_SEED } from '../world/state.ts';
import { cairnSite, type CairnSite } from './site.ts';
import { BIN, BINS, SHAPES, canPlace, createStack, growStack, stoneLabel, type Stack, type Stone } from './stack.ts';
import {
  FALLBACK_NAME,
  FOUNDING,
  newStoneId,
  loadCache,
  loadOwn,
  mergeStones,
  saveCache,
  saveOwn,
  type RemoteCache,
  type OwnStone,
  type OwnStones,
  type RemoteStone,
} from './store.ts';
import './cairns.css';

export const CAIRN_PROMPT = 'cairn';
/** Cities this close (m, to the shoreline) get their cairn drawn. */
export const CAIRN_RANGE = 380;
const NEAR_M = 55, // instanced stones inside this camera distance, the silhouette beyond
  NEAR_OUT = 70,
  HOVER_M = 30,
  DROP_H = 1.3,
  DROP_S = 0.34,
  INK = 0.07,
  START_CAP = 64;
const TONES: readonly (readonly [number, number, number])[] = [
  [0.56, 0.58, 0.62],
  [0.66, 0.63, 0.58],
  [0.45, 0.47, 0.52],
  [0.8, 0.77, 0.7],
  [0.6, 0.6, 0.56],
];
const NAMES = ['Tomás', 'Wren', 'Ines', 'Kai', 'Marlo', 'Odile', 'Bram', 'Yuki', 'Noor', 'Pascal'];

export interface CairnBoat {
  x: number;
  z: number;
  speed: number;
}
export interface CairnDeps {
  canvas: HTMLElement;
  audio: Pick<AudioEngine, 'graph'>;
  getSeed(): number;
  force: ThemeId | null;
  persist(): boolean;
  /** Your display name, null before you chose one. */
  name(): string | null;
  showPrompt(id: string, label: string): void;
  hidePrompt(id: string): void;
  /** The shared prompt slot is empty or ours: deliveries and invitations win it. */
  slotFree(): boolean;
  /** Our prompt went away: let the dock's request prompt back in. */
  restorePrompt(): void;
  /** Playing, with no menu, letter or telescope up. */
  enabled(): boolean;
  /** Pointer travel (px) of the last press: a tap is under 6. */
  dragDist(): number;
  /** Focus begins: drop any held movement keys. */
  releaseKeys(): void;
  /** A stone was placed on a cairn (post it); the id is the one the server echoes. */
  onPlace(cairnId: string, stoneId: string): void;
  /** A gentle message (a refused stone). */
  notice(text: string): void;
  /** ?debug&cairn=<n>: every cairn is shown with n stones from fake names (never saved). */
  demo: number | null;
  /** ?debug&cairnfocus=<0..1>: focus starts at once and the climb is held at that fraction. */
  focusDemo: number | null;
}
export interface Cairns {
  /** The camera is (or is blending back from) the focus view: steering and other keys stand down. */
  readonly focused: boolean;
  update(
    dt: number,
    boat: CairnBoat,
    ox: number,
    oz: number,
    playing: boolean,
    city: NearestCity | null,
    camera: PerspectiveCamera,
  ): void;
  /** After every other camera writer: the focus view and the hover label. */
  apply(camera: PerspectiveCamera): void;
  /** The dock prompt was used. */
  use(): void;
  /** Bumped by every ack and reject: a fetch that started before the latest one is stale and must be ignored. */
  readonly epoch: number;
  /** A queued stone was accepted: it now lives in the server's stack (the next fetch confirms its place). */
  ack(cairnId: string, stoneId: string): void;
  /** The server refused a queued stone: take it off the pile; `twice` also says why, gently. */
  reject(cairnId: string, stoneId: string, twice: boolean): void;
  /** S26: the server's stack for a cairn (replaces the previous one). */
  setRemote(cairnId: string, stones: readonly RemoteStone[]): void;
  dispose(): void;
}

const _m = new Matrix4(),
  _q = new Quaternion(),
  _q2 = new Quaternion(),
  _e = new Euler(),
  _p = new Vector3(),
  _s = new Vector3(),
  _o = new Vector3(),
  _d = new Vector3(),
  _t = new Vector3(),
  _c = new Color(),
  _up = new Vector3(0, 1, 0);
const ease = (t: number): number => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};
const hash01 = (a: number, b: number): number => hash3(a, b, 0xca1) / 4294967296;

/** Jitters every vertex radially by a seeded factor in [lo, lo + span] (same position, same jitter, so faces stay joined). */
function jitter(
  geo: BufferGeometry,
  seed: number,
  grid: number,
  lo: number,
  span: number,
  ySquash = 1,
): BufferGeometry {
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i),
      k = lo + span * hash01(hash3(Math.round(x * grid), Math.round(y * grid), Math.round(z * grid)), seed);
    pos.setXYZ(i, x * k, y * (1 + (k - 1) * ySquash), z * k);
  }
  return geo;
}
/** A pebble: a seeded jitter of a polyhedron, flat shaded. */
const pebble = (base: BufferGeometry, seed: number): BufferGeometry => jitter(base, seed, 100, 1.0, 0.24);

/** Welded copy with smooth normals: the inverted-hull outline's geometry. */
function weld(geo: BufferGeometry): BufferGeometry {
  let g = geo.clone();
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g, 1e-3);
  g.computeVertexNormals();
  return g;
}

interface Layer {
  stone: InstancedMesh;
  ink: InstancedMesh;
  cap: number;
}

export function createCairns(scene: Scene, deps: CairnDeps): Cairns {
  const root = new Group();
  root.visible = false;
  scene.add(root);

  // --- meshes ----------------------------------------------------------------------------------------------------
  const geos: BufferGeometry[] = [
    flat(pebble(new IcosahedronGeometry(1, 0), 1)),
    flat(pebble(new DodecahedronGeometry(1, 0), 2)),
    flat(pebble(new IcosahedronGeometry(1, 1), 3)),
  ];
  const inkGeos = geos.map(weld);
  const stoneMat = toonMat(0xffffff),
    inkMat = outlineMat(INK, stoneMat.uniforms['uFogMul']!);
  const layers: (Layer | null)[] = [null, null, null];
  function layer(k: number, need: number): Layer {
    let l = layers[k] ?? null;
    if (l && l.cap >= need) return l;
    if (l) {
      for (const m of [l.stone, l.ink]) {
        m.removeFromParent();
        m.dispose();
      }
    }
    const cap = Math.max(START_CAP, need, (l?.cap ?? 0) * 2);
    const stone = new InstancedMesh(geos[k]!, stoneMat, cap),
      ink = new InstancedMesh(inkGeos[k]!, inkMat, cap);
    stone.instanceColor = new InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    ink.instanceMatrix = stone.instanceMatrix; // one matrix buffer for the stone and its outline
    stone.count = ink.count = 0;
    stone.layers.enable(SHADOW_LAYER);
    root.add(stone, ink);
    l = layers[k] = { stone, ink, cap };
    return l;
  }
  let farMesh: Mesh | null = null;
  const farMat = toonMat(0x8c8e92);

  // --- state -----------------------------------------------------------------------------------------------------
  let own: OwnStones | null = null;
  let remoteMap: RemoteCache | null = null;
  /** The last server stack per cairn (persisted when we persist: acknowledged stones stay visible offline). */
  const remote = (): RemoteCache =>
    (remoteMap ??= deps.persist() && deps.getSeed() === WORLD_SEED ? loadCache() : new Map());
  let epoch = 0;
  let id = '',
    site: CairnSite | null = null,
    stack: Stack = createStack(''),
    stones: Stone[] = [],
    slot = new Uint32Array(0),
    sel = -1, // selected stone (focus) or hovered
    hover = -1,
    near = true,
    started = false,
    seedOk = false,
    boatDist = Infinity,
    dirtyFar = true,
    prompted = false;
  const counts = new Int32Array(SHAPES);
  let drop = -1; // age of the stone being placed (s), -1 for none
  const demoStones = (n: number): Stone[] => {
    const out: Stone[] = [FOUNDING],
      now = Date.now();
    for (let i = 1; i < n; i++)
      out.push({ id: `demo${i}`, by: NAMES[(i * 7) % NAMES.length]!, at: now - (n - i) * 17 * 3600e3, mine: false });
    return out;
  };
  const ownOf = (cid: string): OwnStone[] => (own ??= loadOwn()).get(cid) ?? [];
  function dropOwn(cid: string, sid: string): void {
    own = own ?? loadOwn();
    const l = (own.get(cid) ?? []).filter((o) => o.id !== sid);
    if (l.length) own.set(cid, l);
    else own.delete(cid);
    if (deps.persist()) saveOwn(own);
  }
  const compose = (i: number, lift: number): void => {
    _e.set(stack.pitch[i]!, -stack.yaw[i]!, stack.roll[i]!, 'YXZ');
    _m.compose(
      _p.set(stack.x[i]!, stack.y[i]! + lift, stack.z[i]!),
      _q.setFromEuler(_e),
      _s.set(stack.hx[i]!, stack.hy[i]!, stack.hz[i]!),
    );
  };
  const paint = (i: number, lit: boolean): void => {
    const t = TONES[Math.floor(stack.tone[i]! * TONES.length) % TONES.length]!,
      v = 0.88 + 0.24 * hash01(stack.idSeed, i);
    _c.setRGB(t[0] * v, t[1] * v, t[2] * v);
    if (lit) _c.setRGB(Math.min(1, _c.r + 0.3), Math.min(1, _c.g + 0.27), Math.min(1, _c.b + 0.14));
    const l = layers[stack.shape[i]!]!;
    l.stone.setColorAt(slot[i]!, _c);
    l.stone.instanceColor!.needsUpdate = true;
  };
  /** Write stones [from, n) into the instance buffers (growing them when needed). */
  function fill(from: number): void {
    const n = stack.n;
    if (slot.length < n) {
      const s = new Uint32Array(Math.max(n, slot.length * 2));
      s.set(slot);
      slot = s;
    }
    if (from === 0) counts.fill(0);
    const need = new Int32Array(SHAPES);
    for (let i = from; i < n; i++) need[stack.shape[i]!]!++;
    let rebuilt = false;
    for (let k = 0; k < SHAPES; k++) {
      const want = counts[k]! + need[k]!,
        l = layers[k];
      if (want > 0 && (!l || l.cap < want)) {
        layer(k, want);
        rebuilt = true;
      }
    }
    if (rebuilt && from > 0) {
      fill(0); // a buffer was replaced: write everything again
      return;
    }
    for (let i = from; i < n; i++) {
      const k = stack.shape[i]!,
        l = layers[k]!;
      slot[i] = counts[k]!++;
      compose(i, 0);
      l.stone.setMatrixAt(slot[i]!, _m);
      paint(i, false);
    }
    for (let k = 0; k < SHAPES; k++) {
      const l = layers[k];
      if (!l) continue;
      l.stone.count = l.ink.count = counts[k]!;
      l.stone.instanceMatrix.needsUpdate = true;
      l.stone.computeBoundingSphere();
      l.ink.computeBoundingSphere();
    }
    dirtyFar = true;
  }
  /** One lathe silhouette from the pile's radial profile, roughened by a seeded jitter: the far LOD. */
  function rebuildFar(): void {
    const top = new Float32Array(BINS);
    let hi = 0,
      last = 0;
    for (let b = BINS - 1; b >= 0; b--) {
      hi = Math.max(hi, stack.profile[b]!);
      top[b] = hi;
      if (hi > 0 && last === 0) last = b;
    }
    const pts: Vector2[] = [new Vector2((last + 1) * BIN + 0.1, 0)];
    for (let b = last; b >= 0; b--) pts.push(new Vector2(Math.max(0.01, b * BIN + BIN * 0.6), top[b]!));
    pts.push(new Vector2(0.01, top[0]! + 0.05));
    const g = new LatheGeometry(pts, 11);
    jitter(g, stack.idSeed, 40, 0.9, 0.2, 0.4);
    disposeFar();
    farMesh = addOutlined(root, g, farMat, 0.09); // flat copy + hull (addOutlined copies the geometry)
    g.dispose();
    dirtyFar = false;
  }
  function disposeFar(): void {
    if (!farMesh) return;
    for (const o of [farMesh, ...farMesh.children]) {
      o.removeFromParent();
      if (o instanceof Mesh) {
        o.geometry.dispose();
        if (o.material !== farMat) (o.material as ShaderMaterial).dispose();
      }
    }
    farMesh = null;
  }

  /** (Re)build the stack for the active cairn from its stone list. */
  function load(): void {
    const own_ = seedOk && deps.demo === null ? ownOf(id) : [];
    stones = deps.demo !== null ? demoStones(deps.demo) : mergeStones(own_, remote().get(id) ?? []);
    stack = createStack(id);
    growStack(stack, stones.length);
    for (const l of layers) if (l) l.stone.count = l.ink.count = 0;
    fill(0);
    sel = hover = -1;
    labelFor = -1;
  }
  function append(s: Stone): void {
    stones.push(s);
    const from = stack.n;
    growStack(stack, stones.length);
    fill(from);
  }

  // --- sound: stone on stone --------------------------------------------------------------------------------------
  let noise: AudioBuffer | null = null;
  function clack(): void {
    const g = deps.audio.graph();
    if (!g) return;
    const { ctx, sfx } = g;
    if (!noise) {
      noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.05), ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    }
    const hit = (at: number, f: number, gain: number): void => {
      const t = ctx.currentTime + at,
        o = ctx.createOscillator(),
        og = ctx.createGain(),
        n = ctx.createBufferSource(),
        bp = ctx.createBiquadFilter(),
        ng = ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(f * 0.42, t + 0.07);
      og.gain.setValueAtTime(0.0001, t);
      og.gain.exponentialRampToValueAtTime(gain, t + 0.004);
      og.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
      n.buffer = noise;
      bp.type = 'bandpass';
      bp.frequency.value = f * 3.2;
      bp.Q.value = 1.1;
      ng.gain.setValueAtTime(gain * 1.4, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(og).connect(sfx);
      n.connect(bp).connect(ng).connect(sfx);
      o.start(t);
      o.stop(t + 0.13);
      n.start(t);
      o.onended = () => {
        for (const x of [o, og, n, bp, ng]) x.disconnect();
      };
    };
    hit(0, 1250 + Math.random() * 300, 0.3); // the landing
    hit(0.075, 880 + Math.random() * 200, 0.15); // it settles
  }

  // --- placing ---------------------------------------------------------------------------------------------------
  function place(): void {
    if (!site || !canPlace(stones)) return;
    const o: OwnStone = { id: newStoneId(), at: Date.now(), by: deps.name() ?? FALLBACK_NAME };
    if (deps.demo === null && seedOk) {
      // always kept in memory (load() rebuilds the pile from it); written to storage only when the stone will be posted
      own ??= loadOwn();
      own.set(id, [...(own.get(id) ?? []), o]);
      if (deps.persist()) saveOwn(own);
    }
    append({ id: o.id, by: o.by, at: o.at, mine: true });
    deps.onPlace(id, o.id);
    drop = 0;
    dropped = false;
    announce(`Stone added to the cairn. ${stones.length} stones.`);
  }
  let dropped = false;

  // --- DOM: label, live region, focus bar ----------------------------------------------------------------------------
  const label = el('p', 'cn-label');
  label.setAttribute('aria-hidden', 'true');
  const live = el('p', 'cn-live');
  live.setAttribute('role', 'status');
  live.setAttribute('aria-live', 'polite');
  const bar = el('div', 'cn-bar');
  bar.hidden = true;
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Cairn');
  const btn = (text: string, aria: string, run: () => void): HTMLButtonElement => {
    const b = el('button', 'cn-btn', text);
    b.type = 'button';
    b.setAttribute('aria-label', aria);
    b.addEventListener('click', run);
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    return b;
  };
  const count = el('span', 'cn-count');
  bar.append(
    btn('Back', 'Leave the cairn (Escape)', () => exit()),
    btn('↓', 'Older stone', () => step(-1)),
    count,
    btn('↑', 'Newer stone', () => step(1)),
  );
  document.body.append(label, live, bar);
  let labelOn = false,
    labelFor = -1;
  const announce = (t: string): void => void (live.textContent = t);

  // --- focus -----------------------------------------------------------------------------------------------------
  let focus = false,
    k = 0, // blend 0..1 between the chase camera and the focus view
    t = 0, // seconds in focus
    ty = 0,
    angle = 0,
    camDist = 4,
    sweepS = 5;
  const sweep = (): number => (deps.focusDemo !== null ? deps.focusDemo : Math.min(1, t / sweepS));
  function enter(): void {
    if (focus || !site || !root.visible || !near) return;
    focus = true;
    deps.releaseKeys();
    t = 0;
    sel = -1;
    angle = site.seaward + 0.9;
    ty = stack.y[0]!;
    sweepS = Math.min(9, 3 + 0.7 * Math.log2(1 + stack.n));
    camDist = Math.min(14, 2.4 + stack.radius * 0.75 + stack.height * 0.12);
    bar.hidden = false;
    bar.getBoundingClientRect();
    bar.classList.add('on');
    announce(
      `Cairn, ${stones.length} stones. The camera climbs from the bottom stone to the top. Up and down arrows walk the stones; Escape goes back.`,
    );
  }
  function exit(): void {
    if (!focus) return;
    focus = false;
    bar.classList.remove('on');
    setSel(-1);
  }
  function setSel(i: number): void {
    if (sel === i) return;
    if (sel >= 0 && sel < stack.n) paint(sel, false);
    sel = i;
    if (i >= 0) {
      paint(i, true);
      announce(`Stone ${i + 1} of ${stones.length}. ${stoneLabel(stones[i]!)}.`);
      count.textContent = `${i + 1} / ${stones.length}`;
    } else count.textContent = '';
  }
  function step(d: number): void {
    if (!focus || sweep() < 1) return;
    setSel(Math.min(stack.n - 1, Math.max(0, (sel < 0 ? stack.apex : sel) + d)));
  }

  // --- pointer picking (ray vs the stones' ellipsoids, yaw only) ------------------------------------------------------
  let px = -1,
    py = -1,
    ptrIn = false,
    tapped = false;
  const onMove = (e: PointerEvent): void => {
    const r = deps.canvas.getBoundingClientRect();
    px = ((e.clientX - r.left) / r.width) * 2 - 1;
    py = -(((e.clientY - r.top) / r.height) * 2 - 1);
    ptrIn = e.pointerType !== 'touch';
  };
  const onLeave = (): void => void (ptrIn = false);
  const onUp = (e: PointerEvent): void => {
    onMove(e);
    ptrIn = e.pointerType !== 'touch';
    if (deps.dragDist() < 6 && deps.enabled()) tapped = true;
  };
  deps.canvas.addEventListener('pointermove', onMove);
  deps.canvas.addEventListener('pointerleave', onLeave);
  deps.canvas.addEventListener('pointerup', onUp);
  /** The stone under the pointer, or -1. `_o`/`_d` hold the ray in cairn-local space. */
  function pick(camera: PerspectiveCamera): number {
    _o.copy(camera.position).sub(root.position);
    _d.set(px, py, 0.5).unproject(camera).sub(camera.position).normalize();
    let best = -1,
      bt = Infinity;
    const n = stack.n;
    for (let i = 0; i < n; i++) {
      const c = Math.cos(stack.yaw[i]!),
        s = Math.sin(stack.yaw[i]!),
        ox_ = _o.x - stack.x[i]!,
        oy = _o.y - stack.y[i]!,
        oz_ = _o.z - stack.z[i]!,
        ix = 1 / (stack.hx[i]! * 1.18),
        iy = 1 / (stack.hy[i]! * 1.35),
        iz = 1 / (stack.hz[i]! * 1.18),
        a0 = (ox_ * c + oz_ * s) * ix,
        b0 = oy * iy,
        c0 = (oz_ * c - ox_ * s) * iz,
        a1 = (_d.x * c + _d.z * s) * ix,
        b1 = _d.y * iy,
        c1 = (_d.z * c - _d.x * s) * iz,
        A = a1 * a1 + b1 * b1 + c1 * c1,
        B = a0 * a1 + b0 * b1 + c0 * c1,
        C = a0 * a0 + b0 * b0 + c0 * c0 - 1,
        disc = B * B - A * C;
      if (disc < 0) continue;
      const tt = (-B - Math.sqrt(disc)) / A;
      if (tt > 0 && tt < bt) {
        bt = tt;
        best = i;
      }
    }
    return best;
  }

  // --- keys ------------------------------------------------------------------------------------------------------
  const onKey = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (focus) {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation(); // the pause menu must not see this Esc
        exit();
      } else if (e.code === 'ArrowUp' || e.code === 'PageUp') {
        e.preventDefault();
        step(1);
      } else if (e.code === 'ArrowDown' || e.code === 'PageDown') {
        e.preventDefault();
        step(-1);
      } else if (e.code === 'Home' || e.code === 'End') {
        e.preventDefault();
        if (sweep() >= 1) setSel(e.code === 'Home' ? 0 : stack.n - 1);
      }
    } else if (e.code === 'KeyC' && !e.repeat && deps.enabled() && root.visible && boatDist < HOVER_M * 1.5) {
      e.preventDefault();
      enter();
    }
  };
  addEventListener('keydown', onKey, true);

  // --- per frame ---------------------------------------------------------------------------------------------------
  return {
    get focused() {
      return focus;
    },
    use: place,
    get epoch() {
      return epoch;
    },
    ack(cid, sid) {
      epoch++;
      const l = ownOf(cid).find((o) => o.id === sid);
      if (!l) return;
      dropOwn(cid, sid);
      const r = remote().get(cid) ?? [];
      if (!r.some((x) => x.id === sid)) remote().set(cid, [...r, { id: sid, by: l.by, at: l.at, mine: true }]);
      if (deps.persist()) saveCache(remote());
      if (cid === id) load();
    },
    reject(cid, sid, twice) {
      epoch++;
      if (!ownOf(cid).some((o) => o.id === sid)) return;
      dropOwn(cid, sid);
      if (cid === id) load();
      if (twice) deps.notice('The cairn already carries your last stone. Let someone else add one.');
    },
    setRemote(cid, list) {
      remote().delete(cid); // re-insert last: the cache keeps the most recent cairns
      remote().set(cid, list);
      if (deps.persist()) saveCache(remote());
      if (cid === id) load();
    },
    update(dt, boat, ox, oz, playing, city, camera) {
      const cid = city?.id ?? '';
      if (cid !== id) {
        if (focus) exit();
        id = cid;
        seedOk = deps.getSeed() === WORLD_SEED;
        site = cid ? cairnSite(cid, deps.getSeed(), deps.force) : null;
        drop = -1;
        if (site) load();
        else for (const l of layers) if (l) l.stone.count = l.ink.count = 0;
      }
      const vis = site !== null && city !== null && city.dist <= CAIRN_RANGE;
      root.visible = vis;
      if (!vis || !site) {
        if (focus) exit();
      } else {
        root.position.set(site.x - ox, site.y, site.z - oz);
        const cd = Math.hypot(camera.position.x - root.position.x, camera.position.z - root.position.z);
        if (near ? cd > NEAR_OUT : cd < NEAR_M) near = !near;
        const wantNear = near || focus;
        for (const l of layers) if (l) l.stone.visible = l.ink.visible = wantNear;
        if (!wantNear && (dirtyFar || !farMesh)) rebuildFar();
        if (farMesh) farMesh.visible = !wantNear;
        boatDist = Math.hypot(boat.x - site.x, boat.z - site.z);
      }

      // placing: the new stone drops onto the pile, and clacks as it lands
      if (drop >= 0) {
        drop += dt;
        const i = stack.n - 1,
          u = Math.min(1, drop / DROP_S),
          l = layers[stack.shape[i]!]!;
        compose(i, DROP_H * (1 - u) * (1 - u));
        l.stone.setMatrixAt(slot[i]!, _m);
        l.stone.instanceMatrix.needsUpdate = true;
        if (u >= 1 && !dropped) {
          dropped = true;
          clack();
        }
        if (drop > DROP_S + 0.2) drop = -1;
      }

      // dock prompt: tied up at the dock, and the last stone wasn't yours
      const tip = vis && city ? dockTip(city.id, deps.getSeed(), deps.force) : null,
        can =
          playing &&
          tip !== null &&
          stones.length > 0 &&
          canPlace(stones) &&
          Math.hypot(boat.x - tip.x, boat.z - tip.z) <= DOCK_RANGE &&
          Math.abs(boat.speed) <= DOCK_SPEED &&
          deps.slotFree() &&
          !focus;
      if (can) {
        deps.showPrompt(CAIRN_PROMPT, 'Add a stone to the cairn');
        prompted = true;
      } else if (prompted) {
        deps.hidePrompt(CAIRN_PROMPT);
        deps.restorePrompt();
        prompted = false;
      }

      if (!playing && focus) exit();
      if (focus) {
        t += dt;
        angle += dt * 0.16;
      }
      k = deps.focusDemo !== null ? Number(focus) : k + (Number(focus) - k) * (1 - Math.exp(-dt * 4)); // the demo is held still for screenshots
      if (k < 0.004 && !focus) k = 0;
      if (deps.focusDemo !== null && !started && vis && site && near && playing) {
        started = true;
        enter();
      }
    },
    apply(camera) {
      if (!root.visible || !site) return setLabel(false);
      if (focus && sweep() >= 1 && sel < 0) setSel(stack.apex);
      // the camera: orbit the pile, its look-at climbing from the bottom stone to the top, then gliding between stones
      if (k > 0) {
        const p = sweep(),
          rise = ease(p) * (stack.height - stack.y[0]!) + stack.y[0]!,
          want = sel >= 0 ? stack.y[sel]! : rise;
        ty = deps.focusDemo !== null || sel < 0 ? want : ty + (want - ty) * 0.08;
        const e = ease(k),
          cx = root.position.x,
          cz = root.position.z,
          d = camDist * (0.85 + 0.15 * (1 - p)); // settles slightly closer at the top
        _t.set(cx, root.position.y + ty - 0.3 - d * 0.06, cz); // aim a little low: the pile rides above the bar
        _p.set(cx + Math.sin(angle) * d, root.position.y + ty + 0.35 + d * 0.2, cz + Math.cos(angle) * d);
        _m.lookAt(_p, _t, _up);
        _q2.setFromRotationMatrix(_m);
        camera.position.lerp(_p, e);
        camera.quaternion.slerp(_q2, e);
        camera.updateMatrixWorld();
      }
      // hover / tap
      let h = -1;
      const hovering = (ptrIn || k > 0.5) && boatDist < 400 && (near || focus);
      if (
        hovering &&
        ptrIn &&
        deps.enabled() &&
        Math.hypot(camera.position.x - root.position.x, camera.position.z - root.position.z) < (focus ? 40 : HOVER_M)
      )
        h = pick(camera);
      if (tapped) {
        tapped = false;
        // a touch tap has no hover: pick under the tap itself
        const near_ =
            Math.hypot(camera.position.x - root.position.x, camera.position.z - root.position.z) <
            (focus ? 40 : HOVER_M),
          i = near_ ? pick(camera) : -1;
        if (focus) {
          if (i >= 0 && sweep() >= 1) setSel(i);
        } else if (i >= 0) enter();
      }
      hover = h;
      const show = hover >= 0 ? hover : focus && sweep() >= 1 ? sel : -1;
      if (show >= 0 && show < stones.length) {
        if (labelFor !== show) {
          labelFor = show; // the text only changes with the stone: no per-frame strings
          label.textContent = stoneLabel(stones[show]!);
        }
        _p.set(stack.x[show]!, stack.y[show]! + stack.hy[show]! + 0.28, stack.z[show]!)
          .add(root.position)
          .project(camera);
        const onScreen = _p.z < 1 && Math.abs(_p.x) < 1.1 && Math.abs(_p.y) < 1.1;
        if (onScreen) {
          label.style.left = `${Math.round(((_p.x + 1) / 2) * innerWidth)}px`;
          label.style.top = `${Math.round(((1 - _p.y) / 2) * innerHeight)}px`;
        }
        setLabel(onScreen);
      } else setLabel(false);
    },
    dispose() {
      removeEventListener('keydown', onKey, true);
      deps.canvas.removeEventListener('pointermove', onMove);
      deps.canvas.removeEventListener('pointerleave', onLeave);
      deps.canvas.removeEventListener('pointerup', onUp);
      for (const l of layers)
        if (l) {
          for (const m of [l.stone, l.ink]) {
            m.removeFromParent();
            m.dispose();
          }
        }
      disposeFar();
      root.removeFromParent();
      for (const g of [...geos, ...inkGeos]) g.dispose();
      for (const m of [stoneMat, inkMat, farMat]) m.dispose();
      label.remove();
      live.remove();
      bar.remove();
    },
  };
  function setLabel(on: boolean): void {
    if (on !== labelOn) {
      labelOn = on;
      label.classList.toggle('on', on);
    }
  }
}
