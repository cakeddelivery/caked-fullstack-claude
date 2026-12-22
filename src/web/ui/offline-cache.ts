import { ApiError, get, type ApiResult } from './api.js';
import { h } from './dom.js';
import { currentOwner } from './offline-queue.js';
import { getRow, loadAll, putRow, removeRow, type StoredRow } from './offline-store.js';

/**
 * Last good answer of the screens a driver needs to keep working without signal (order form data, regions, outlets,
 * the open order). Online the server's answer is always used and stored; only when the connection is down or too weak
 * to answer in time does the stored copy stand in. It is per account and wiped at sign-out (offline-queue `clear`).
 */
type CacheRow = StoredRow & { path: string; data: unknown; savedAt: number };
const MAX_ENTRIES = 300;
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const WEAK_SIGNAL_MS = 12_000;

const keyOf = (owner: string, path: string): string => owner + '|' + path;

export type CachedResult<T> = ApiResult<T> & { fromCache: boolean; savedAt?: number };

export async function getCached<T>(path: string, timeoutMs = WEAK_SIGNAL_MS): Promise<CachedResult<T>> {
  const owner = currentOwner();
  try {
    const result = await get<T>(path, { timeoutMs, retry: false });
    if (owner) void putRow<CacheRow>('cache', { id: keyOf(owner, path), ownerId: owner, path, data: result.data, savedAt: Date.now() }).catch(() => undefined);
    return { ...result, fromCache: false };
  } catch (error) {
    if (owner && error instanceof ApiError && (error.code === 'NETWORK' || error.code === 'TIMEOUT' || error.status >= 500)) {
      const hit = await getRow<CacheRow>('cache', keyOf(owner, path));
      if (hit) return { data: hit.data as T, page: null, requestId: null, fromCache: true, savedAt: hit.savedAt };
    }
    throw error;
  }
}

/** Small line under a screen drawn from the stored copy, so an old balance or status is never mistaken for the current one. */
export const storedNote = (fromCache: boolean): HTMLElement | null => (fromCache ? h('small', { class: 'ce-hint ce-keep' }, 'Tidak Ada Sinyal. Data Terakhir Yang Tersimpan Di HP.') : null);

/** The stored copy of `path` right now (no network), or null. Lets a screen draw instantly and refresh behind it. */
export async function peekCached<T>(path: string): Promise<T | null> {
  const owner = currentOwner();
  if (!owner) return null;
  const hit = await getRow<CacheRow>('cache', keyOf(owner, path)).catch(() => undefined);
  return hit && Date.now() - hit.savedAt < MAX_AGE_MS ? (hit.data as T) : null;
}

/** Every stored copy whose path starts with `prefix` (used to search outlets/customers already seen on this phone while offline). */
export async function cachedUnder<T>(prefix: string): Promise<T[]> {
  const owner = currentOwner();
  if (!owner) return [];
  const rows = (await loadAll<CacheRow>('cache')).filter((row) => row.ownerId === owner && row.path === prefix);
  return rows.flatMap((row) => (Array.isArray(row.data) ? (row.data as T[]) : []));
}

/** Keeps the cache small: drops old copies, then the oldest beyond the limit. Called when the account is known. */
export async function pruneCache(): Promise<void> {
  const rows = (await loadAll<CacheRow>('cache')).sort((a, b) => b.savedAt - a.savedAt);
  const stale = rows.filter((row, index) => index >= MAX_ENTRIES || Date.now() - row.savedAt > MAX_AGE_MS);
  for (const row of stale) await removeRow('cache', row.id).catch(() => undefined);
}

const IDENTITY_ROW = 'last-identity';
/** The last signed-in identity, so the app can open (read-only on the server side) when it is started with no signal at all. */
export async function rememberIdentity(identity: object): Promise<void> {
  await putRow<CacheRow>('cache', { id: IDENTITY_ROW, path: IDENTITY_ROW, data: identity, savedAt: Date.now() }).catch(() => undefined);
}
export async function recallIdentity<T>(): Promise<T | null> {
  const row = await getRow<CacheRow>('cache', IDENTITY_ROW);
  return row && Date.now() - row.savedAt < MAX_AGE_MS ? (row.data as T) : null;
}
