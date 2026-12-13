// Live presence: who is where, a cell index for interest management, plausibility checks and gesture relay.
import { MAX_SPEED } from '../src/boat/physics.ts';
import {
  GESTURE_BURST,
  GESTURE_PER_SEC,
  MAX_SNAP,
  type Fix,
  type GestureKind,
  type PlayerSnap,
  type ServerMsg,
} from '../src/shared/protocol.ts';
import type { PlayerPos } from './http.ts';
import { RateLimiter } from './ratelimit.ts';

/** Side of one interest cell (m). A snapshot covers the 5×5 cells around the receiver (at least ±400 m). */
export const CELL_M = 200;
const RADIUS_CELLS = 2;
/** A fix is plausible within this speed (m/s) times the time since the last accepted one, plus slack for jitter. */
const SPEED_SLACK = 1.5 * MAX_SPEED,
  DIST_SLACK_M = 3;
/** After this long without an accepted fix the next one counts as a first fix (a stalled tab, a debug teleport). */
const RESET_MS = 30_000;
/** Players that sent nothing for this long drop out of snapshots (they are about to time out). */
const STALE_MS = 15_000;
/** A `tp` fix skips the plausibility check at most this often. */
const TP_EVERY_MS = 60_000;

export interface Entry {
  id: string;
  name: string;
  send(m: ServerMsg): void;
  fix: Fix | null;
  /** Server time of the last accepted fix. */
  at: number;
  cell: number;
  /** Last snapshot was empty: skip sending another empty one. */
  quiet: boolean;
  gestures: RateLimiter;
  tpAt: number;
  /** This player as others see them; rebuilt once per accepted fix, not once per neighbour. */
  snap: PlayerSnap | null;
}

const cellOf = (v: number): number => Math.floor(v / CELL_M);
const key = (cx: number, cz: number): number => (cx + 1e6) * 2e6 + (cz + 1e6);

export class Presence {
  private readonly byId = new Map<string, Entry>();
  private readonly cells = new Map<number, Set<Entry>>();
  private readonly positions: Map<string, PlayerPos>;
  private readonly now: () => number;

  constructor(positions: Map<string, PlayerPos>, now: () => number) {
    this.positions = positions;
    this.now = now;
  }

  get size(): number {
    return this.byId.size;
  }

  /** A second connection of the same player replaces the first (which is left without an entry). */
  add(id: string, name: string, send: (m: ServerMsg) => void): Entry {
    const old = this.byId.get(id);
    if (old) this.remove(old);
    const e: Entry = {
      id,
      name,
      send,
      fix: null,
      at: 0,
      cell: 0,
      quiet: false,
      gestures: new RateLimiter({ capacity: GESTURE_BURST, perSec: GESTURE_PER_SEC }),
      tpAt: -Infinity,
      snap: null,
    };
    this.byId.set(id, e);
    return e;
  }

  remove(e: Entry): void {
    if (this.byId.get(e.id) !== e) return;
    this.byId.delete(e.id);
    this.positions.delete(e.id);
    if (e.fix) {
      this.unindex(e);
      this.near(e, (o) => o.send({ t: 'leave', id: e.id }));
    }
  }

  /** Accepts a fix unless it implies an impossible jump. Returns whether it was accepted. */
  update(e: Entry, f: Fix, tp = false): boolean {
    if (this.byId.get(e.id) !== e) return false;
    const t = this.now(),
      last = e.fix;
    const jump = tp && t - e.tpAt >= TP_EVERY_MS;
    if (jump) e.tpAt = t;
    if (last && !jump && t - e.at < RESET_MS) {
      const dt = Math.max(0, t - e.at) / 1000;
      if (Math.hypot(f.x - last.x, f.z - last.z) > SPEED_SLACK * dt + DIST_SLACK_M) return false;
    }
    const first = !last || t - e.at >= RESET_MS;
    if (last) this.unindex(e);
    e.fix = f;
    e.at = t;
    e.snap = { id: e.id, name: e.name, ...f, t };
    e.cell = key(cellOf(f.x), cellOf(f.z));
    let set = this.cells.get(e.cell);
    if (!set) this.cells.set(e.cell, (set = new Set()));
    set.add(e);
    this.positions.set(e.id, { x: f.x, z: f.z, at: t });
    if (first && !last) this.near(e, (o) => o.send({ t: 'join', id: e.id, name: e.name }));
    return true;
  }

  /** Relays a gesture to everyone around the sender. False when it was dropped (no fix yet, or rate limited). */
  gesture(e: Entry, kind: GestureKind): boolean {
    if (!e.fix || e.gestures.take('g', this.now()) > 0) return false;
    this.near(e, (o) => o.send({ t: 'gesture', from: e.id, kind }));
    return true;
  }

  // tick scratch: the nearest MAX_SNAP others, kept sorted by distance (insertion; no full sort, no per-neighbour objects)
  private readonly top: Entry[] = [];
  private readonly topD: number[] = [];
  private readonly out: PlayerSnap[] = [];
  private readonly msg = { t: 'snap' as const, players: this.out };
  private cur: Entry | null = null;
  private tickAt = 0;
  private readonly collect = (o: Entry): void => {
    const e = this.cur!;
    if (!o.snap || this.tickAt - o.at > STALE_MS) return;
    const d = Math.hypot(o.fix!.x - e.fix!.x, o.fix!.z - e.fix!.z),
      top = this.top,
      topD = this.topD;
    let i = this.count;
    if (i === MAX_SNAP) {
      if (d >= topD[i - 1]!) return;
      i--; // overwrite the farthest
    } else this.count++;
    while (i > 0 && topD[i - 1]! > d) {
      top[i] = top[i - 1]!;
      topD[i] = topD[i - 1]!;
      i--;
    }
    top[i] = o;
    topD[i] = d;
  };
  private count = 0;

  /** One snapshot per player: the nearest MAX_SNAP others in the 5×5 cells around them. */
  tick(): void {
    this.tickAt = this.now();
    for (const e of this.byId.values()) {
      if (!e.fix || this.tickAt - e.at > STALE_MS) continue;
      this.cur = e;
      this.count = 0;
      this.near(e, this.collect);
      if (this.count === 0 && e.quiet) continue;
      e.quiet = this.count === 0;
      this.out.length = 0;
      for (let i = 0; i < this.count; i++) this.out.push(this.top[i]!.snap!);
      e.send(this.msg); // serialized synchronously, so the shared message is safe to reuse
    }
    this.cur = null;
  }

  private unindex(e: Entry): void {
    const set = this.cells.get(e.cell);
    set?.delete(e);
    if (set?.size === 0) this.cells.delete(e.cell);
  }

  /** Everyone indexed in the 5×5 cells around `e`, except `e`. */
  private near(e: Entry, fn: (o: Entry) => void): void {
    if (!e.fix) return;
    const cx = cellOf(e.fix.x),
      cz = cellOf(e.fix.z);
    for (let i = -RADIUS_CELLS; i <= RADIUS_CELLS; i++)
      for (let j = -RADIUS_CELLS; j <= RADIUS_CELLS; j++)
        for (const o of this.cells.get(key(cx + i, cz + j)) ?? []) if (o !== e) fn(o);
  }
}
