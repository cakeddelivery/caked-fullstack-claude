import { is } from 'drizzle-orm';
import { PgTransaction } from 'drizzle-orm/pg-core';
import type { Database, Transaction } from '../db/client.js';

/**
 * Tiny in-process TTL cache for rarely-changed master data (pricing rules, rating config) that is read on
 * nearly every quote/order/rating request. Single Node process, no horizontal scaling (docker-compose.prod.yml
 * runs one `app` instance) — an in-memory cache is enough, no need for Redis.
 *
 * Callers must pair this with explicit `clear()` on every write path to the cached table(s) (see
 * `invalidatePricingCache` in pricing/context.ts and `invalidateRatingConfigCache` in insights/service.ts for
 * the exhaustive list). The TTL below is a safety net for a write path that is ever missed, not the primary
 * invalidation mechanism — keep it short enough that stale pricing never survives more than this long.
 */
const DEFAULT_TTL_MS = 30_000;

export function createCache<V>(ttlMs = DEFAULT_TTL_MS) {
  const store = new Map<string, { value: V; expiresAt: number }>();
  // Single-flight: without this, every request that lands in the instant the TTL expires re-runs `load()`
  // concurrently instead of one request refreshing it and the rest waiting on that result — a stampede of
  // redundant queries at every 30s boundary under real traffic (perf audit, 13 Okt 2026).
  const inFlight = new Map<string, Promise<V>>();
  return {
    /**
     * `reader` is what `load` reads with. Inside a transaction a reader neither waits for another request's load nor offers its own:
     * the other load may be queued for the very connection this transaction holds, and a load that dies with this transaction's
     * rollback must not fail someone else's request. It still uses a value that is already there.
     */
    async getOrLoad(key: string, reader: Database | Transaction, load: () => Promise<V>): Promise<V> {
      const hit = store.get(key);
      if (hit && hit.expiresAt > Date.now()) return hit.value;
      if (is(reader, PgTransaction)) return load();
      const pending = inFlight.get(key);
      if (pending) return pending;
      const promise = load()
        .then((value) => { store.set(key, { value, expiresAt: Date.now() + ttlMs }); return value; })
        .finally(() => inFlight.delete(key));
      inFlight.set(key, promise);
      return promise;
    },
    clear(): void { store.clear(); },
  };
}
