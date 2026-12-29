import postgres from 'postgres';

/**
 * Only one process runs the background jobs. During a rolling deploy the old and the new app run side by side for a short
 * while; without this, both would send the same report or run the same nightly close.
 *
 * The lock is a PostgreSQL session advisory lock on a dedicated connection, so it is released by the database itself if the
 * process dies.
 */
const LOCK_NAME = 'cak-ed:background-jobs';
const RETRY_MS = 2_000;

export function runAsLeader(databaseUrl: string, start: () => () => void, log: { info: (message: string) => void; error: (message: string) => void }, retryMs = RETRY_MS): () => Promise<void> {
  let stopJobs: (() => void) | null = null;
  let closed = false;
  let busy = false;
  let backend: number | null = null;
  // max_lifetime/idle_timeout off: postgres.js would otherwise recycle the connection and silently drop the lock with it.
  const client = postgres(databaseUrl, { max: 1, idle_timeout: 0, max_lifetime: null, connect_timeout: 3, onnotice: () => undefined });

  const release = () => { stopJobs?.(); stopJobs = null; backend = null; };
  const tick = async () => {
    if (closed || busy) return;
    busy = true;
    try {
      if (stopJobs) {
        const [row] = await client<{ pid: number }[]>`select pg_backend_pid() as pid`;
        // A new backend means the connection was re-opened, so the old lock is gone: stop and take it again.
        if (row?.pid !== backend) release();
      } else {
        const [row] = await client<{ locked: boolean; pid: number }[]>`select pg_try_advisory_lock(hashtext(${LOCK_NAME})) as locked, pg_backend_pid() as pid`;
        if (row?.locked && !closed) { backend = row.pid; stopJobs = start(); log.info('Background jobs started (this process holds the lock).'); }
      }
    } catch (error) {
      release();
      log.error('Background job lock failed: ' + (error instanceof Error ? error.message : 'unknown'));
    } finally { busy = false; }
  };

  const timer = setInterval(() => void tick(), retryMs);
  timer.unref();
  void tick();

  return async () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    release();
    await client.end({ timeout: 5 });
  };
}
