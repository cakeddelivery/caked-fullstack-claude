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
  return {
    async getOrLoad(key: string, load: () => Promise<V>): Promise<V> {
      const hit = store.get(key);
      if (hit && hit.expiresAt > Date.now()) return hit.value;
      const value = await load();
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
      return value;
    },
    clear(): void { store.clear(); },
  };
}
