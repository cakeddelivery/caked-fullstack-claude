/**
 * Durable device storage for the Driver's offline mode (IndexedDB). It replaces the old localStorage queue, which held
 * about 5 MB in total and silently lost a queued transaction when evidence photos filled it up. Every write here
 * reports failure to the caller, so a transaction is never shown as "saved" when it was not.
 */
export type StoreName = 'queue' | 'refs' | 'cache';
export type StoredRow = { id: string; ownerId?: string };

const DB_NAME = 'ce-offline';
const DB_VERSION = 1;
const STORES: StoreName[] = ['queue', 'refs', 'cache'];

/** Thrown when the device cannot keep a transaction (storage full, blocked or unavailable). */
export class StorageUnavailableError extends Error {
  constructor(message = 'Penyimpanan Di HP Penuh Atau Tidak Tersedia.') { super(message); this.name = 'StorageUnavailableError'; }
}

let opening: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new StorageUnavailableError()); return; }
    let request: IDBOpenDBRequest;
    try { request = indexedDB.open(DB_NAME, DB_VERSION); } catch { reject(new StorageUnavailableError()); return; }
    request.onupgradeneeded = () => {
      for (const name of STORES) if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name, { keyPath: 'id' });
    };
    request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };
    request.onerror = () => reject(new StorageUnavailableError());
    request.onblocked = () => reject(new StorageUnavailableError());
  }).catch((error: unknown) => { opening = null; throw error; });
  return opening;
}

/** Runs one transaction and resolves only when it has committed to disk. */
async function run<T>(store: StoreName, mode: IDBTransactionMode, work: (objects: IDBObjectStore) => IDBRequest | null): Promise<T> {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    let transaction: IDBTransaction;
    try { transaction = db.transaction(store, mode); } catch { reject(new StorageUnavailableError()); return; }
    let result: unknown;
    const request = work(transaction.objectStore(store));
    if (request) request.onsuccess = () => { result = request.result; };
    transaction.oncomplete = () => resolve(result as T);
    transaction.onerror = () => reject(new StorageUnavailableError());
    transaction.onabort = () => reject(new StorageUnavailableError());
  });
}

export async function loadAll<T extends StoredRow>(store: StoreName): Promise<T[]> {
  try { return await run<T[]>(store, 'readonly', (objects) => objects.getAll()); } catch { return []; }
}
export const putRow = <T extends StoredRow>(store: StoreName, value: T): Promise<void> => run<void>(store, 'readwrite', (objects) => objects.put(value));
export const removeRow = (store: StoreName, id: string): Promise<void> => run<void>(store, 'readwrite', (objects) => objects.delete(id));
export const clearStore = (store: StoreName): Promise<void> => run<void>(store, 'readwrite', (objects) => objects.clear());
export async function getRow<T extends StoredRow>(store: StoreName, id: string): Promise<T | null> {
  try { return (await run<T | undefined>(store, 'readonly', (objects) => objects.get(id))) ?? null; } catch { return null; }
}
