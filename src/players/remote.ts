// Other players' boats: a pool of the nearest SHOWN_MAX, interpolated 200 ms behind, sitting on the waves.
// Name tag and gesture bubbles are DOM labels (textContent only). Boats arrive by rising from the sea (RISE_S) and leave by sinking bow-down with a list (SINK_S); the water mask is off while the deck is under.
import { PerspectiveCamera, Vector3, type Scene } from 'three';
import type { Hull } from '../boat/bump.ts';
import { createRemoteBoat, type RemoteBoat } from '../boat/model.ts';
import { createTrack, pushFix, sampleTrack, type Pose, type Track } from '../net/interp.ts';
import type { GestureKind, ServerMsg } from '../shared/protocol.ts';
import { el } from '../ui/shell.ts';
import { farFlat } from '../ocean/waves.ts';
import { windAt, type Wind } from '../world/wind.ts';
import { createRemoteRig, stepRemoteRig, type RemoteRig } from './rig.ts';
import './players.css';

/** Boats drawn at once; the server may know up to MAX_SNAP around you. */
export const SHOWN_MAX = 16;
/** Name tags show within this distance (m). */
const TAG_R = 60;
/** The gesture HUD shows for a boat this close (m). */
export const HUD_R = 80;
/** Two boats this close (m), both stopped for ANCHOR_S seconds, are anchored alongside. */
const ANCHOR_R = 15,
  ANCHOR_S = 5,
  STOPPED = 0.5,
  ANCHOR_LEAVE = 30;
const FLASH_S = 2.4,
  BUBBLE_S = 3,
  RISE_S = 2.5,
  SINK_S = 3,
  /** Depth (m) of a boat at fade 0: below the tallest mast. */
  DEPTH = 7,
  /** A player missing from this many ms of snapshots is gone. */
  GONE_MS = 1500;
const ICON: Partial<Record<GestureKind, string>> = { wave: '👋', anchor: '⚓' };

export interface Nearest {
  id: string;
  name: string;
  /** Metres from your boat; Infinity when nobody is around. */
  dist: number;
}

/** A DOM label that follows a point; transform is written only when it moves a pixel. */
interface Label {
  node: HTMLElement;
  x: number;
  y: number;
}
/** ±0.25 rad from a hash of the id. */
const hashList = (id: string): number => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0;
  return ((h & 1023) / 1023 - 0.5) * 0.5;
};
const label = (cls: string): Label => {
  const node = el('p', cls);
  node.setAttribute('aria-hidden', 'true');
  document.body.appendChild(node);
  return { node, x: -1, y: -1 };
};

interface Remote {
  id: string;
  name: string;
  track: Track;
  pose: Pose;
  /** Latest fix, for choosing the nearest. */
  fx: number;
  fz: number;
  seen: number;
  shown: boolean;
  boatId: string;
  /** Latest fix's hoist; undefined from old clients/servers. */
  fixHoist: number | undefined;
  rig: RemoteRig;
  lamp: boolean;
  lampShown: boolean;
  boat: RemoteBoat | null;
  loading: boolean;
  /** 0..1 rise from the sea; `leaving` takes it back to 0 and drops the entry. */
  fade: number;
  /** Sink list side and size (rad), from the id. */
  list: number;
  leaving: boolean;
  heave: number;
  pitch: number;
  roll: number;
  flashAt: number;
  bubbleAt: number;
  anchorT: number;
  anchored: boolean;
  dist: number;
  tag: Label;
  bubble: Label;
  /** The boat id of the instance in `boat`. */
  builtId: string;
}

export interface RemotesOpts {
  scene: Scene;
  camera: PerspectiveCamera;
  /** Sea height at world (x, z) and sim time t. */
  height(x: number, z: number, t: number): number;
  /** Anchored alongside someone. */
  anchored(name: string): void;
}

export interface Frame {
  /** performance.now()-style local clock (ms), the same one `handle` stamps arrivals with. */
  nowMs: number;
  dt: number;
  /** Sim time for the wave height. */
  t: number;
  /** Shared world time, for the wind. */
  worldSec: number;
  /** Your boat: world position, speed, and local-space height of its group. */
  x: number;
  z: number;
  speed: number;
  y: number;
  ox: number;
  oz: number;
  /** Labels and anchoring only while sailing. */
  playing: boolean;
}

export interface Remotes {
  /** Feed every server message. */
  handle(m: ServerMsg, nowMs: number): void;
  update(f: Frame): void;
  /** The closest remote boat as of the last update. */
  readonly nearest: Nearest;
  /** Interpolated hulls of the visible remote boats (first `hullCount` entries) for the local boat's soft collision. */
  readonly hulls: readonly Hull[];
  readonly hullCount: number;
  /** Local effect of your own gesture (bubble, flash). */
  selfGesture(kind: GestureKind, nowMs: number): void;
  /** Your lamp override while flashing: 1 on, 0 off, -1 not flashing. */
  selfFlash(nowMs: number): number;
  dispose(): void;
}

const _p = new Vector3();
const _wind: Wind = { x: 0, z: 0, strength: 0 };
const flashOn = (nowMs: number, at: number): number =>
  nowMs - at > FLASH_S * 1000 ? -1 : Math.floor((nowMs - at) / 250) % 2 === 0 ? 1 : 0;

export function createRemotes(o: RemotesOpts): Remotes {
  const all = new Map<string, Remote>();
  const order: Remote[] = [];
  const nearest: Nearest = { id: '', name: '', dist: Infinity };
  const me = { x: 0, z: 0 };
  const hulls: Hull[] = [];
  let hullCount = 0;
  const byDist = (a: Remote, b: Remote): number => a.dist - b.dist;
  let rankAt = 0;
  let selfFlashAt = -1e9,
    selfBubbleAt = -1e9;
  const selfBubble = label('pl-bubble');

  function make(id: string, name: string): Remote {
    const tag = label('pl-tag'),
      bubble = label('pl-bubble');
    tag.node.textContent = name;
    const r: Remote = {
      id,
      name,
      track: createTrack(),
      pose: { x: 0, z: 0, yaw: 0, speed: 0 },
      fx: 0,
      fz: 0,
      seen: 0,
      shown: false,
      boatId: '',
      fixHoist: undefined,
      rig: createRemoteRig(),
      lamp: false,
      lampShown: false,
      boat: null,
      loading: false,
      fade: 0,
      list: hashList(id),
      leaving: false,
      heave: 0,
      pitch: 0,
      roll: 0,
      flashAt: -1e9,
      bubbleAt: -1e9,
      anchorT: 0,
      anchored: false,
      dist: Infinity,
      tag,
      bubble,
      builtId: '',
    };
    all.set(id, r);
    return r;
  }

  function drop(r: Remote): void {
    r.boat?.dispose();
    r.boat = null;
    r.tag.node.remove();
    r.bubble.node.remove();
    all.delete(r.id);
  }

  function ensureBoat(r: Remote): void {
    if (r.loading || (r.boat && r.boatId === r.builtId)) return;
    r.loading = true;
    const want = r.boatId;
    void createRemoteBoat(want).then((b) => {
      r.loading = false;
      if (!b) return;
      if (!all.has(r.id) || !r.shown || r.boatId !== want) return b.dispose();
      r.boat?.dispose();
      r.boat = b;
      r.builtId = want;
      o.scene.add(b.group);
      r.lampShown = !r.lamp; // force the first setLamp
    });
  }

  /** Projects local (x, y, z) to the screen and moves the label. Returns false when off screen. */
  function place(l: Label, x: number, y: number, z: number): boolean {
    _p.set(x, y, z).project(o.camera);
    if (!(_p.z < 1 && Math.abs(_p.x) < 1.1 && Math.abs(_p.y) < 1.1)) return false;
    const sx = Math.round(((_p.x + 1) / 2) * innerWidth),
      sy = Math.round(((1 - _p.y) / 2) * innerHeight);
    if (sx !== l.x || sy !== l.y) {
      l.x = sx;
      l.y = sy;
      l.node.style.transform = `translate(calc(${sx}px - 50%), calc(${sy}px - 100%))`;
    }
    return true;
  }

  return {
    nearest,
    hulls,
    get hullCount() {
      return hullCount;
    },
    handle(m, nowMs) {
      if (m.t === 'snap') {
        for (const p of m.players) {
          const r = all.get(p.id) ?? make(p.id, p.name);
          if (r.leaving) continue;
          r.seen = nowMs;
          r.fx = p.x;
          r.fz = p.z;
          r.lamp = p.lamp;
          if (r.name !== p.name) r.tag.node.textContent = r.name = p.name;
          r.boatId = p.boat;
          r.fixHoist = p.hoist;
          pushFix(r.track, p.t, p.x, p.z, p.yaw, p.speed, nowMs);
        }
      } else if (m.t === 'leave') {
        const r = all.get(m.id);
        if (r) r.leaving = true;
      } else if (m.t === 'gesture') {
        const r = all.get(m.from);
        if (!r || r.leaving || m.kind === 'horn') return; // old clients may still send horns: ignored
        if (m.kind === 'flash') r.flashAt = nowMs;
        else {
          r.bubbleAt = nowMs;
          r.bubble.node.textContent = ICON[m.kind] ?? '';
        }
      }
    },
    update(f) {
      me.x = f.x;
      me.z = f.z;
      // rank: which ones get a boat
      if (f.nowMs - rankAt > 500) {
        rankAt = f.nowMs;
        order.length = 0;
        for (const r of all.values()) {
          r.dist = r.leaving ? Infinity : Math.hypot(r.fx - f.x, r.fz - f.z);
          order.push(r);
        }
        order.sort(byDist);
        for (let i = 0; i < order.length; i++) order[i]!.shown = i < SHOWN_MAX && !order[i]!.leaving;
      }
      windAt(f.worldSec, _wind);
      let best: Remote | null = null;
      hullCount = 0;
      for (const r of all.values()) {
        if (!r.leaving && f.nowMs - r.seen > GONE_MS) r.leaving = true;
        if (r.leaving || !r.shown) r.fade = Math.max(0, r.fade - f.dt / SINK_S);
        else if (r.boat) r.fade = Math.min(1, r.fade + f.dt / RISE_S);
        if (r.shown && !r.leaving) ensureBoat(r);
        if (!r.boat) {
          if (r.leaving && !r.loading) drop(r);
          continue;
        }
        if (r.leaving && r.fade === 0) {
          drop(r);
          continue;
        }
        if (!r.shown && r.fade === 0) {
          r.boat.dispose();
          r.boat = null;
          r.rig.init = false;
          r.tag.node.classList.remove('on');
          r.bubble.node.classList.remove('on');
          continue;
        }
        sampleTrack(r.track, f.nowMs, r.pose);
        const { x, z, yaw } = r.pose;
        r.dist = Math.hypot(x - f.x, z - f.z);
        if (!r.leaving && r.fade > 0.7) {
          const h = hulls[hullCount] ?? (hulls[hullCount] = { x: 0, z: 0, yaw: 0 });
          h.x = x;
          h.z = z;
          h.yaw = yaw;
          hullCount++;
        }
        if (!r.leaving && (!best || r.dist < best.dist)) best = r;
        // sit on the sea: four hull samples like the player's boat, smoothed
        const ff = farFlat(x, z, f.x, f.z),
          c = Math.cos(yaw),
          s = Math.sin(yaw),
          h0 = o.height(x + -2.2 * s, z + -2.2 * c, f.t) * ff,
          h1 = o.height(x + 1.6 * s, z + 1.6 * c, f.t) * ff,
          h2 = o.height(x - 0.8 * c, z + 0.8 * s, f.t) * ff,
          h3 = o.height(x + 0.8 * c, z - 0.8 * s, f.t) * ff,
          k = 1 - Math.exp(-f.dt * 6);
        r.heave += ((h0 + h1 + h2 + h3) / 4 - r.heave) * k;
        r.pitch += (Math.atan2(h0 - h1, 3.8) * 0.9 - r.pitch) * k;
        r.roll += (Math.atan2(h3 - h2, 1.6) * 0.9 - r.roll) * k;
        const e = r.fade * r.fade * (3 - 2 * r.fade); // smoothstep
        const g = r.boat.group;
        const u = 1 - r.fade; // one curve both ways: sinking is it forwards (ease-in), rising backwards (ease-out)
        g.position.set(x - f.ox, r.heave + 0.1 - DEPTH * u * u, z - f.oz);
        g.rotation.set(r.pitch - 0.35 * u, yaw, r.roll + r.list * u, 'YXZ'); // -x pitch = bow down (boats face -Z)
        r.boat.setMask(DEPTH * u * u < 0.7); // deck ~0.3 m under: no hole in the sea
        const fl = flashOn(f.nowMs, r.flashAt),
          lamp = fl >= 0 ? fl === 1 : r.lamp;
        stepRemoteRig(r.rig, f.dt, yaw, r.pose.speed, _wind.x, _wind.z, _wind.strength, r.fixHoist);
        r.boat.setRig(r.rig.trim, r.rig.hoist);
        if (lamp !== r.lampShown) r.boat.setLamp((r.lampShown = lamp));
        // labels
        const showTag = f.playing && !r.leaving && e > 0.9 && r.dist <= TAG_R;
        r.tag.node.classList.toggle('on', showTag && place(r.tag, g.position.x, g.position.y + 3.4, g.position.z));
        const showBub = f.playing && f.nowMs - r.bubbleAt < BUBBLE_S * 1000;
        r.bubble.node.classList.toggle(
          'on',
          showBub && place(r.bubble, g.position.x, g.position.y + 4.6, g.position.z),
        );
        // anchored alongside: both stopped and close for a while
        if (
          f.playing &&
          !r.leaving &&
          Math.abs(f.speed) < STOPPED &&
          Math.abs(r.pose.speed) < STOPPED &&
          r.dist < ANCHOR_R
        ) {
          r.anchorT += f.dt;
          if (r.anchorT >= ANCHOR_S && !r.anchored) {
            r.anchored = true;
            o.anchored(r.name);
          }
        } else {
          r.anchorT = 0;
          if (r.dist > ANCHOR_LEAVE) r.anchored = false;
        }
      }
      nearest.id = best?.id ?? '';
      nearest.name = best?.name ?? '';
      nearest.dist = best?.dist ?? Infinity;
      // own bubble
      const sb = f.playing && f.nowMs - selfBubbleAt < BUBBLE_S * 1000;
      selfBubble.node.classList.toggle('on', sb && place(selfBubble, f.x - f.ox, f.y + 4.2, f.z - f.oz));
    },
    selfGesture(kind, nowMs) {
      if (kind === 'flash') selfFlashAt = nowMs;
      else {
        selfBubbleAt = nowMs;
        selfBubble.node.textContent = ICON[kind] ?? '';
      }
    },
    selfFlash: (nowMs) => flashOn(nowMs, selfFlashAt),
    dispose() {
      order.length = 0;
      order.push(...all.values());
      for (const r of order) drop(r);
      selfBubble.node.remove();
    },
  };
}
