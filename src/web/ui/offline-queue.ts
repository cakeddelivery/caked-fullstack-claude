import { ApiError, patch, post } from './api.js';

/**
 * Limited offline mode for the Driver (AGENTS.md §5.4/§9.7 offline policy, AC-DRV-007): while the connection is
 * down, a progress update or a self-input order draft is kept here with a pending state instead of being lost or
 * silently retried against a dead socket. Nothing here is ever treated as the official record — the server write
 * only happens once `flush()` succeeds, exactly like an online submit.
 */
export type QueuedAction = {
  id: string; kind: 'driver-progress' | 'driver-order-create'; method: 'POST' | 'PATCH'; path: string; body: unknown;
  idempotencyKey: string; label: string; queuedAt: number; status: 'pending' | 'conflict'; error?: string;
};

const STORAGE_KEY = 'ce-offline-queue';
type Listener = (items: QueuedAction[]) => void;
const listeners = new Set<Listener>();

function read(): QueuedAction[] {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as QueuedAction[]; } catch { return []; }
}

function write(items: QueuedAction[]): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(items)); } catch { /* private/blocked storage: queue still works for this tab, just not across reloads */ }
  for (const listener of listeners) listener(items);
}

export function list(): QueuedAction[] { return read(); }
export function count(): number { return read().length; }

/** Called immediately with the current queue, then again on every change; returns an unsubscribe function. */
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  listener(read());
  return () => listeners.delete(listener);
}

export function enqueue(kind: QueuedAction['kind'], method: 'POST' | 'PATCH', path: string, body: unknown, label: string): string {
  const item: QueuedAction = { id: crypto.randomUUID(), kind, method, path, body, idempotencyKey: crypto.randomUUID(), label, queuedAt: Date.now(), status: 'pending' };
  write([...read(), item]);
  return item.id;
}

/** Manual resolution for a conflict (or a change of mind on a still-pending item): drops it from the queue for good. */
export function discard(id: string): void { write(read().filter((item) => item.id !== id)); }

/** Puts a conflicted item back to pending so the next flush retries it (used by the "Coba lagi" action). */
export function retry(id: string): void {
  const items = read();
  const found = items.find((item) => item.id === id);
  if (found) { found.status = 'pending'; delete found.error; write(items); }
}

let flushing = false;

/**
 * Sends every pending item in the order it was queued. The same idempotency key is reused on every attempt, so a
 * write that actually reached the server before the connection dropped is never duplicated. A network/timeout
 * failure stops the run (still offline) without touching later items; any other failure (stale version, validation)
 * marks that one item `conflict` for manual resolution and moves on to the rest.
 */
export async function flush(): Promise<void> {
  if (flushing) return;
  flushing = true;
  try {
    for (const item of read()) {
      if (item.status === 'conflict') continue;
      try {
        await (item.method === 'POST' ? post : patch)(item.path, item.body, { idempotencyKey: item.idempotencyKey, timeoutMs: 45_000 });
        discard(item.id);
      } catch (error) {
        if (error instanceof ApiError && (error.code === 'NETWORK' || error.code === 'TIMEOUT')) return;
        const items = read();
        const found = items.find((row) => row.id === item.id);
        if (found) { found.status = 'conflict'; found.error = error instanceof Error ? error.message : 'Gagal disinkronkan.'; write(items); }
      }
    }
  } finally { flushing = false; }
}

let started = false;
/** Call once at app startup: flushes on reconnect, and once immediately if already online (covers a queue left over from a killed tab). */
export function startAutoFlush(): void {
  if (started) return;
  started = true;
  window.addEventListener('online', () => { void flush(); });
  if (navigator.onLine) void flush();
}
