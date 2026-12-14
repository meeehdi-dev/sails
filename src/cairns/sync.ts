// PURE reconcile of one player's cairn stones: unacknowledged own stones (saved), stones the server acknowledged but whose
// server list we have not seen yet (memory), and the server's last stack per cairn (saved cache). The pile you see is always
// `mergeStones(acked + pending, server list)`, so no ordering of ack / fetch / reject can make a stone vanish.
import {
  loadCache,
  loadOwn,
  mergeStones,
  saveCache,
  saveOwn,
  type OwnStone,
  type OwnStones,
  type RemoteCache,
  type RemoteStone,
} from './store.ts';
import type { Stone } from './stack.ts';

export interface CairnSync {
  /** The stack of cairn `cid`, oldest first (founding stone first). */
  stones(cid: string): Stone[];
  /** A stone you just placed (unacknowledged). */
  add(cid: string, o: OwnStone): void;
  /** The server accepted the stone: it stays in the pile until a server list contains it. */
  ack(cid: string, sid: string): void;
  /** The server refused the stone: gone. True when it was one of ours. */
  reject(cid: string, sid: string): boolean;
  /** A fresh server list (replaces the cached one). A list that predates one of our acked stones does not erase it. */
  setRemote(cid: string, list: readonly RemoteStone[]): void;
  /** Someone else's stone pushed live: appended to the cached server list (a no-op when the list is unknown or has it). True when added. */
  addRemote(cid: string, s: RemoteStone): boolean;
}

export function createSync(persist: () => boolean, storage?: Storage | null): CairnSync {
  let own: OwnStones | null = null,
    cache: RemoteCache | null = null;
  const acked = new Map<string, OwnStone[]>();
  const ownMap = (): OwnStones => (own ??= loadOwn(storage));
  const remote = (): RemoteCache => (cache ??= persist() ? loadCache(storage) : new Map());
  const keep = (m: OwnStones, cid: string, l: OwnStone[]): void => {
    if (l.length) m.set(cid, l);
    else m.delete(cid);
  };
  return {
    stones: (cid) => mergeStones([...(acked.get(cid) ?? []), ...(ownMap().get(cid) ?? [])], remote().get(cid) ?? []),
    add(cid, o) {
      ownMap().set(cid, [...(ownMap().get(cid) ?? []), o]);
      if (persist()) saveOwn(ownMap(), storage);
    },
    ack(cid, sid) {
      const l = ownMap().get(cid) ?? [],
        o = l.find((x) => x.id === sid);
      if (!o) return;
      keep(
        ownMap(),
        cid,
        l.filter((x) => x !== o),
      );
      if (persist()) saveOwn(ownMap(), storage);
      acked.set(cid, [...(acked.get(cid) ?? []), o]);
      const r = remote().get(cid);
      if (r && !r.some((x) => x.id === sid)) {
        remote().set(cid, [...r, { id: sid, by: o.by, at: o.at, mine: true }]); // only onto a real server list, never as a pile of one
        if (persist()) saveCache(remote(), storage);
      }
    },
    reject(cid, sid) {
      const l = ownMap().get(cid) ?? [];
      if (!l.some((x) => x.id === sid)) return false;
      keep(
        ownMap(),
        cid,
        l.filter((x) => x.id !== sid),
      );
      if (persist()) saveOwn(ownMap(), storage);
      return true;
    },
    addRemote(cid, s) {
      const r = remote().get(cid);
      if (!r || r.some((x) => x.id === s.id)) return false; // without a base list we cannot know the order: the next fetch brings it
      remote().set(cid, [...r, s]);
      if (persist()) saveCache(remote(), storage);
      return true;
    },
    setRemote(cid, list) {
      remote().delete(cid); // re-insert last: the cache keeps the most recent cairns
      remote().set(cid, list);
      const ids = new Set(list.map((x) => x.id)),
        a = (acked.get(cid) ?? []).filter((x) => !ids.has(x.id));
      if (a.length) acked.set(cid, a);
      else acked.delete(cid);
      if (persist()) saveCache(remote(), storage);
    },
  };
}
