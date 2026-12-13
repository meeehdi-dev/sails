// In-memory token buckets keyed by string (token hash or IP). Single process only.
export interface BucketSpec {
  /** Burst size. */
  capacity: number;
  /** Tokens refilled per second. */
  perSec: number;
}

interface Bucket {
  tokens: number;
  at: number;
}

const MAX_KEYS = 50_000;
const PRUNE_EVERY_MS = 10_000;

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  private readonly spec: BucketSpec;
  private lastPrune = 0;

  constructor(spec: BucketSpec) {
    this.spec = spec;
  }

  /** Takes one token. Returns 0 when allowed, else the seconds to wait. */
  take(key: string, now: number): number {
    const { capacity, perSec } = this.spec;
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= MAX_KEYS) this.makeRoom(now);
      b = { tokens: capacity, at: now };
      this.buckets.set(key, b);
    }
    b.tokens = Math.min(capacity, b.tokens + ((now - b.at) / 1000) * perSec);
    b.at = now;
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return 0;
    }
    return Math.ceil((1 - b.tokens) / perSec);
  }

  /** At the cap: sweep full buckets at most every PRUNE_EVERY_MS, else evict the oldest key (O(1)). */
  private makeRoom(now: number): void {
    if (now - this.lastPrune >= PRUNE_EVERY_MS) {
      this.lastPrune = now;
      for (const [k, b] of this.buckets) {
        if (b.tokens + ((now - b.at) / 1000) * this.spec.perSec >= this.spec.capacity) this.buckets.delete(k);
      }
    }
    if (this.buckets.size >= MAX_KEYS) {
      const oldest = this.buckets.keys().next();
      if (!oldest.done) this.buckets.delete(oldest.value);
    }
  }
}
