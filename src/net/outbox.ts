// Claims waiting for the server (S23+ discoveries, stones, stars...). Global, persisted, capped, de-duplicated by kind+key,
// retried strictly in order. Other slices: `outbox.enqueue(kind, key, payload)` and `outbox.setHandler(kind, fn)`.
import { CAIRN_KIND } from './sharedcairns.ts';
import { CATCH_KIND } from './sharedfish.ts';
import { LANTERN_KIND } from './sharedlanterns.ts';
import { SKY_KIND } from './sharedsky.ts';
import { DISCOVERY_KIND } from './shared.ts';
import { readGlobal, writeGlobal } from '../store.ts';

export const OUTBOX_KEY = 'sails:outbox';
export const OUTBOX_CAP = 100;
export const MAX_TRIES = 20;
export const MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const MAX_FIELD = 128,
  MAX_PAYLOAD_CHARS = 2000;

export interface OutboxEntry {
  kind: string;
  key: string;
  /** JSON-able; the handler sanitizes it again. */
  payload: unknown;
  at: number;
  /** Handler throws so far; the claim is dropped at MAX_TRIES. Offline retries are not counted. */
  tries: number;
}

/** ok: delivered. drop: the server refused for good (4xx), forget it. retry: try again later; stops this drain to keep order. */
export type DrainResult = 'ok' | 'drop' | 'retry';
export type OutboxHandler = (payload: unknown, entry: OutboxEntry) => Promise<DrainResult>;

export interface Outbox {
  /** A second claim with the same kind+key replaces the payload and keeps its place in the queue. */
  enqueue(kind: string, key: string, payload: unknown): void;
  setHandler(kind: string, handler: OutboxHandler): void;
  entries(): readonly OutboxEntry[];
  /** Called after every enqueue (the online session uses it to drain soon). */
  onEnqueue(fn: () => void): void;
  /** Re-read the persisted queue (another tab wrote it). */
  reload(): void;
  /** Sends queued entries in order until one says retry. Kinds without a handler are left alone. */
  drain(): Promise<void>;
}

const field = (v: unknown): string | null =>
  typeof v === 'string' && v.length > 0 && v.length <= MAX_FIELD ? v : null;

export function sanitizeOutbox(raw: unknown): OutboxEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: OutboxEntry[] = [];
  const seen = new Set<string>();
  for (const e of raw as unknown[]) {
    const o = (typeof e === 'object' && e !== null ? e : {}) as Record<string, unknown>;
    const kind = field(o.kind),
      key = field(o.key);
    if (!kind || !key || seen.has(`${kind}\0${key}`)) continue;
    seen.add(`${kind}\0${key}`);
    out.push({
      kind,
      key,
      payload: o.payload ?? null,
      at: typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : 0,
      tries: typeof o.tries === 'number' && Number.isFinite(o.tries) ? Math.max(0, Math.floor(o.tries)) : 0,
    });
  }
  return out.slice(-OUTBOX_CAP);
}

/** Kinds the game still sends; old clients may have queued others (removed features), which are dropped on load. */
export const KNOWN_KINDS: readonly string[] = [DISCOVERY_KIND, CATCH_KIND, CAIRN_KIND, SKY_KIND, LANTERN_KIND];

export function createOutbox(
  opts: { storage?: Storage | null; cap?: number; now?: () => number; kinds?: readonly string[] } = {},
): Outbox {
  const cap = opts.cap ?? OUTBOX_CAP;
  const now = opts.now ?? Date.now;
  const load = (): OutboxEntry[] =>
    sanitizeOutbox(readGlobal(OUTBOX_KEY, (r) => r, opts.storage))
      .filter((e) => !opts.kinds || opts.kinds.includes(e.kind))
      .slice(-cap);
  let list = load();
  let enqueued: (() => void) | undefined;
  const handlers = new Map<string, OutboxHandler>();
  let draining = false;
  const persist = (): void => void writeGlobal(OUTBOX_KEY, list, opts.storage);

  return {
    enqueue(kind, key, payload) {
      const k = field(kind),
        id = field(key);
      let text: string | undefined;
      try {
        text = JSON.stringify(payload);
      } catch {
        // unserializable payloads are refused below
      }
      if (!k || !id || text === undefined || text.length > MAX_PAYLOAD_CHARS) return;
      const entry: OutboxEntry = { kind: k, key: id, payload: JSON.parse(text) as unknown, at: now(), tries: 0 };
      const i = list.findIndex((e) => e.kind === k && e.key === id);
      if (i >= 0) list = list.map((e, j) => (j === i ? entry : e));
      else list = [...list, entry].slice(-cap); // full: the oldest claim goes
      persist();
      enqueued?.();
    },
    onEnqueue: (fn) => void (enqueued = fn),
    reload: () => void (list = load()),
    setHandler: (kind, h) => void handlers.set(kind, h),
    entries: () => list,
    async drain() {
      if (draining) return;
      draining = true;
      try {
        const tried = new Set<OutboxEntry>();
        for (;;) {
          const e = list.find((x) => handlers.has(x.kind) && !tried.has(x));
          if (!e) break;
          tried.add(e);
          let r: DrainResult;
          if (now() - e.at > MAX_AGE_MS) r = 'drop';
          else
            try {
              r = await handlers.get(e.kind)!(e.payload, e);
            } catch {
              // a throwing handler counts; too many throws and the claim is dropped so it cannot block the queue forever
              const tries = e.tries + 1;
              if (tries < MAX_TRIES) {
                list = list.map((x) => (x === e ? { ...x, tries } : x));
                persist();
                break;
              }
              r = 'drop';
            }
          if (r === 'retry') break;
          list = list.filter((x) => x !== e); // a claim re-enqueued meanwhile is a new object and stays
          persist();
        }
      } finally {
        draining = false;
      }
    },
  };
}

/** The game's outbox. */
export const outbox: Outbox = createOutbox({ kinds: KNOWN_KINDS });
