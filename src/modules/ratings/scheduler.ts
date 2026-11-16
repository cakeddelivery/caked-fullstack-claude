import type { Database } from '../../db/client.js';
import { refreshDriverQuality } from './quality.js';

/** Every hour the quality score of all drivers is recomputed (ratings refresh it at once; completion and declined offers change without a rating). */
export function startQualityScheduler(db: Database, log: { info: (message: string) => void; error: (message: string) => void }): () => void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { const total = await refreshDriverQuality(db); log.info('Driver quality refreshed for ' + total + ' drivers'); } catch (error) { log.error('Driver quality refresh failed: ' + (error instanceof Error ? error.message : String(error))); } finally { busy = false; }
  };
  const first = setTimeout(() => { void tick(); }, 60_000);
  const timer = setInterval(() => { void tick(); }, 3_600_000);
  first.unref(); timer.unref();
  return () => { clearTimeout(first); clearInterval(timer); };
}
