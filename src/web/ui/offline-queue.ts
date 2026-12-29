import { ApiError, credentials, get, patch, post, refreshSession } from './api.js';
import { clearStore, loadAll, putRow, removeRow, StorageUnavailableError } from './offline-store.js';
import { groupKey, isTransientStatus, lateBody, orderPathOf, REF_PATTERN, refToken, resolvePath, type QueuedKind } from './offline-logic.js';

export { StorageUnavailableError } from './offline-store.js';
export type { QueuedKind } from './offline-logic.js';

/**
 * Offline mode for the Driver (AGENTS.md §5.4/§9.7, AC-DRV-007): while the connection is down or too weak to finish a
 * request, a transaction is kept on the device (IndexedDB) with a pending state instead of being lost or retried against
 * a dead socket. Nothing here is the official record: the server write only happens once `flush()` succeeds, exactly like
 * an online submit, and the server still decides price, commission, balance and validity.
 */
export type ResolveOutlet = { slot: 'pickup' | number; body: { name: string; address: string; region_name?: string; service_code?: string } };
export type QueuedAction = {
  id: string; kind: QueuedKind; method: 'POST' | 'PATCH'; path: string; body: unknown;
  idempotencyKey: string; ownerId?: string; label: string; queuedAt: number; status: 'pending' | 'conflict'; error?: string;
  /** Order created offline: later actions refer to it as `{ref:<ref>}` until the server has given it an id. */
  ref?: string;
  /** A step queued behind another step of the same order asks the server for the then-current version just before it is sent. */
  refreshVersion?: boolean;
  /** Set once that version was fetched, so a retry after a timeout keeps the same payload (the idempotency key is bound to it). */
  versionPinned?: boolean;
  /** Brand-new outlets typed while offline: created (find-or-create) just before the order is sent. */
  resolveOutlets?: ResolveOutlet[];
};
type RefRow = { id: string; ownerId: string; orderId: string };
type Row = QueuedAction & { id: string };

const LEGACY_KEY = 'ce-offline-queue';
const AUTO_RETRY_MS = 30_000;

/** The signed-in account the queue belongs to. Nothing is shown or sent until it is set, so a shared phone never lets one driver send another's queued actions. */
let owner: string | null = null;
let items: Row[] = [];
const refs = new Map<string, string>();
let ready: Promise<void> = Promise.resolve();
type Listener = (items: QueuedAction[]) => void;
const listeners = new Set<Listener>();

const notify = (): void => { const snapshot = [...items]; for (const listener of listeners) listener(snapshot); };

export function list(): QueuedAction[] { return [...items]; }
export function count(): number { return items.length; }
export function currentOwner(): string | null { return owner; }
/** Resolves once the stored queue of the signed-in account has been read from the device. */
export function whenReady(): Promise<void> { return ready; }

/** Items left in the old localStorage queue by an earlier app version move to the new storage once, then the old key is removed. */
async function migrateLegacy(userId: string): Promise<void> {
  let legacy: Row[] = [];
  try { legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? '[]') as Row[]; } catch { legacy = []; }
  if (!legacy.length) return;
  for (const row of legacy) if (row.ownerId === userId && row.id) await putRow('queue', row).catch(() => undefined);
  try { localStorage.removeItem(LEGACY_KEY); } catch { /* blocked storage: nothing left to clean */ }
}

/** Binds the queue to the signed-in account: items left by anyone else are dropped from the device, then pending ones are sent. */
export function setOwner(userId: string | null): void {
  owner = userId;
  items = [];
  refs.clear();
  if (userId === null) { notify(); return; }
  ready = (async () => {
    await migrateLegacy(userId);
    const [stored, storedRefs] = await Promise.all([loadAll<Row>('queue'), loadAll<RefRow>('refs')]);
    for (const row of stored) if (row.ownerId !== userId) await removeRow('queue', row.id).catch(() => undefined);
    for (const row of storedRefs) { if (row.ownerId === userId) refs.set(row.id, row.orderId); else await removeRow('refs', row.id).catch(() => undefined); }
    if (owner !== userId) return;
    items = stored.filter((row) => row.ownerId === userId).sort((a, b) => a.queuedAt - b.queuedAt);
    notify();
  })();
  void ready.then(() => flush());
}

/** Sign-out: nothing queued (names, numbers, photos of customers) or cached stays on the device. */
export function clear(): void {
  owner = null;
  items = [];
  refs.clear();
  ready = Promise.resolve();
  notify();
  try { localStorage.removeItem(LEGACY_KEY); } catch { /* ignore */ }
  for (const store of ['queue', 'refs', 'cache'] as const) void clearStore(store).catch(() => undefined);
}

/** Called immediately with the current queue, then again on every change; returns an unsubscribe function. */
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  listener(list());
  return () => listeners.delete(listener);
}

export type EnqueueOptions = { idempotencyKey?: string; ref?: string; refreshVersion?: boolean; resolveOutlets?: ResolveOutlet[] };

/**
 * Keeps a transaction on the device. Resolves only after it is really written; rejects (StorageUnavailableError) when the
 * device could not keep it, so the screen never tells a driver "saved" when it was not. Pass the same `idempotencyKey` the
 * failed online attempt used: if that attempt reached the server after all, it is then never created twice.
 */
export async function enqueue(kind: QueuedKind, method: 'POST' | 'PATCH', path: string, body: unknown, label: string, options: EnqueueOptions = {}): Promise<string> {
  await ready;
  if (owner === null) throw new StorageUnavailableError('Sesi Belum Siap. Muat Ulang Aplikasi Lalu Coba Lagi.');
  const item: Row = {
    id: crypto.randomUUID(), kind, method, path, body, idempotencyKey: options.idempotencyKey ?? crypto.randomUUID(), label, queuedAt: Date.now(), status: 'pending', ownerId: owner,
    ...(options.ref ? { ref: options.ref } : {}), ...(options.refreshVersion ? { refreshVersion: true } : {}), ...(options.resolveOutlets?.length ? { resolveOutlets: options.resolveOutlets } : {}),
  };
  await putRow('queue', item);
  items = [...items, item];
  notify();
  return item.id;
}

async function save(item: Row): Promise<void> { await putRow('queue', item).catch(() => undefined); }

function drop(id: string): void {
  items = items.filter((item) => item.id !== id);
  void removeRow('queue', id).catch(() => undefined);
  notify();
}

/** Manual resolution for a conflict (or a change of mind on a still-pending item): drops it from the queue for good, together with the steps that were waiting on the same order it created. */
export function discard(id: string): void {
  const found = items.find((item) => item.id === id);
  if (!found) return;
  const dependents = found.ref ? items.filter((item) => item.id !== id && item.path.includes(refToken(found.ref!))) : [];
  for (const dependent of dependents) drop(dependent.id);
  drop(id);
}

/** Puts a conflicted item back to pending so the next flush retries it (used by the "Coba lagi" action). */
export function retry(id: string): void {
  const found = items.find((item) => item.id === id);
  if (!found) return;
  found.status = 'pending'; delete found.error;
  void save(found);
  notify();
  void flush();
}

/** Waiting actions of one order (by its id, or by the local reference of an order created offline), oldest first. */
export function forOrder(orderKey: string): QueuedAction[] {
  // An order created offline is known by its local reference until it is sent; afterwards by its real id, so both count.
  const aliases = new Set([orderKey, ...[...refs].filter(([, id]) => id === orderKey).map(([ref]) => refToken(ref))]);
  return items.filter((item) => { const group = groupKey(item); return group !== null && aliases.has(group); });
}

/** The server id of an order that was created offline, once it has been sent; null before that. */
export function orderIdForRef(ref: string): string | null { return refs.get(ref) ?? null; }

let flushing = false;

function markConflict(item: Row, error: unknown): void {
  item.status = 'conflict';
  item.error = error instanceof Error ? error.message : 'Gagal Disinkronkan.';
  void save(item);
  notify();
}

/** Back online after a start without signal: the session cookie is exchanged for an access token first. */
async function ensureSession(): Promise<boolean> {
  if (credentials.token) return true;
  return (await refreshSession()) === 'ok';
}

/**
 * Sends every pending item in the order it was queued. The same idempotency key is reused on every attempt, so a write
 * that actually reached the server before the connection dropped is never duplicated. A network/timeout/server-busy
 * failure stops the run (still offline) without touching later items; any other failure (stale version, validation,
 * insufficient balance) marks that one item `conflict` for manual resolution, and the later steps of the same order wait
 * behind it while the rest continue.
 */
export async function flush(): Promise<void> {
  if (flushing || owner === null) return;
  await ready;
  if (!items.length || !navigator.onLine) return;
  flushing = true;
  const me = owner;
  try {
    if (!(await ensureSession())) return;
    const held = new Set<string>();
    for (const item of [...items]) {
      if (owner !== me) return;
      const group = groupKey(item);
      if (item.status === 'conflict') { if (group) held.add(group); continue; }
      if (group && held.has(group)) continue;
      try {
        let path = item.path;
        if (REF_PATTERN.test(path)) {
          const resolved = resolvePath(path, refs);
          if (!resolved) { markConflict(item, new Error('Order Awalnya Belum Tersinkron Atau Sudah Dibuang.')); if (group) held.add(group); continue; }
          path = resolved;
        }
        const body = item.body as Record<string, unknown>;
        if (item.resolveOutlets?.length) {
          for (const resolve of [...item.resolveOutlets]) {
            // Sent later without the driver watching: the server reuses the outlet that is clearly the same one (no popup). A text that
            // is not an outlet name at all leaves the order without a master outlet instead of holding the order back.
            try {
              const { data } = await post<{ id: string }>('driver/outlets/resolve', { ...resolve.body, unattended: true }, { timeoutMs: 30_000 });
              const target = resolve.slot === 'pickup' ? (body.pickup as Record<string, unknown>) : (body.extra_pickups as Record<string, unknown>[])[resolve.slot];
              if (target) target.outlet_id = data.id;
            } catch (error) {
              if (!(error instanceof ApiError) || error.code !== 'OUTLET_NAME_INVALID') throw error;
            }
            item.resolveOutlets = item.resolveOutlets.filter((entry) => entry !== resolve);
          }
          delete item.resolveOutlets;
          await save(item);
        }
        if (item.refreshVersion && !item.versionPinned && typeof body?.expected_version === 'number') {
          const { data } = await get<{ state_version: number }>(orderPathOf(path.split('/')[2]!), { timeoutMs: 30_000, retry: false });
          body.expected_version = data.state_version;
          item.versionPinned = true;
          await save(item);
        }
        const { data } = await (item.method === 'POST' ? post : patch)<{ id?: string }>(path, lateBody(item.kind, item.body, item.queuedAt), { idempotencyKey: item.idempotencyKey, timeoutMs: 45_000 });
        if (item.kind === 'driver-order-create' && item.ref && data?.id) {
          refs.set(item.ref, data.id);
          await putRow('refs', { id: item.ref, ownerId: me, orderId: data.id }).catch(() => undefined);
        }
        drop(item.id);
      } catch (error) {
        if (error instanceof StorageUnavailableError) return;
        if (error instanceof ApiError && (error.code === 'NETWORK' || error.code === 'TIMEOUT' || isTransientStatus(error.status))) return;
        markConflict(item, error);
        if (group) held.add(group);
      }
    }
  } finally { flushing = false; }
}

let started = false;
/** Call once at app startup: flushes on reconnect, and retries every 30 s while something waits (weak signal comes and goes without an `online` event). */
export function startAutoFlush(): void {
  if (started) return;
  started = true;
  window.addEventListener('online', () => { void flush(); });
  window.setInterval(() => { if (items.some((item) => item.status === 'pending')) void flush(); }, AUTO_RETRY_MS);
}
