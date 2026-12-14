// PURE list of map events that were not confirmed by the server yet. It outlives a reconnect (which clears the in-memory
// record) and is emptied only on a seed change; after the record reloads, everything still pending is posted again.
export interface Pending<T> {
  add(id: string, item: T): void;
  /** Confirmed by the server: forget it. */
  done(id: string): void;
  has(id: string): boolean;
  /** Everything still unconfirmed, oldest first. */
  list(): T[];
  clear(): void;
}

/** At most `cap` entries; past that the oldest are dropped (a long offline sail must not grow without bound). */
export function createPending<T>(cap = 64): Pending<T> {
  const m = new Map<string, T>();
  return {
    add(id, item) {
      if (m.has(id)) return;
      m.set(id, item);
      if (m.size > cap) m.delete(m.keys().next().value!);
    },
    done: (id) => void m.delete(id),
    has: (id) => m.has(id),
    list: () => [...m.values()],
    clear: () => m.clear(),
  };
}
