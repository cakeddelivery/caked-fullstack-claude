import { createStepUpGate, type StepUpSource } from './step-up-gate.js';

export type FieldIssue = { field: string; code: string };
export type PageInfo = { limit: number; next_cursor: string | null; has_more: boolean; total?: number; counts?: Record<string, number> };
type Envelope<T> = { data: T; meta?: { request_id?: string; page?: PageInfo; /** The name the access pages use for `page`. */ pagination?: PageInfo }; error?: { code?: string; message?: string; details?: unknown } };
export type ApiResult<T> = { data: T; page: PageInfo | null; requestId: string | null };

export class ApiError extends Error {
  /** From the Retry-After header of a 429: how long the server asks to wait. */
  retryAfterSeconds?: number;
  constructor(message: string, readonly status: number, readonly code: string, readonly issues: FieldIssue[] = [], readonly details?: unknown) { super(message); }
}

// The access token lives only in this module's memory: never in storage, cookies or URLs.
// A refresh cookie (httpOnly, invisible to scripts) renews it, so a reload or a closed tab does not sign the user out.
let token = '';
let expiresAt = 0;
let onExpired: (() => void) | null = null;
let keepAliveTimer = 0;

export type RefreshState = 'ok' | 'denied' | 'unreachable';
const RENEW_BEFORE_MS = 90_000;

// Tabs of the same browser share the fresh token in memory, so opening a second tab does not need another refresh
// and two tabs do not rotate the cookie against each other.
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('cak-ed-auth');
let accepting: (() => void) | null = null;

function adopt(value: string, expires: number, announce: boolean): void {
  token = value;
  expiresAt = expires;
  if (announce) channel?.postMessage({ type: 'token', token: value, expiresAt: expires });
  scheduleKeepAlive();
}

channel?.addEventListener('message', (event: MessageEvent) => {
  const message = event.data as { type?: string; token?: unknown; expiresAt?: unknown } | null;
  if (!message) return;
  if (message.type === 'token' && typeof message.token === 'string' && typeof message.expiresAt === 'number') {
    if (token || accepting) { adopt(message.token, message.expiresAt, false); accepting?.(); }
  } else if (message.type === 'hello' && token && expiresAt - Date.now() > RENEW_BEFORE_MS) {
    channel.postMessage({ type: 'token', token, expiresAt });
  } else if (message.type === 'logout' && token) {
    token = '';
    expiresAt = 0;
    window.clearTimeout(keepAliveTimer);
    onExpired?.();
  }
});

export const credentials = {
  get token(): string { return token; },
  set(value: string, expires?: string): void { adopt(value, expires ? Date.parse(expires) : Date.now() + 25 * 60_000, false); },
  clear(): void { token = ''; expiresAt = 0; window.clearTimeout(keepAliveTimer); },
  /** Tell the other tabs this browser signed out. */
  announceLogout(): void { channel?.postMessage({ type: 'logout' }); },
};
export function onSessionExpired(handler: () => void): void { onExpired = handler; }

let refreshing: Promise<RefreshState> | null = null;

/** Exchanges the refresh cookie for a new access token. One call at a time, however many requests are waiting for it. */
export function refreshSession(): Promise<RefreshState> {
  refreshing ??= (async (): Promise<RefreshState> => {
    try {
      const response = await fetch('/api/v1/auth/refresh', {
        method: 'POST', headers: { Accept: 'application/json', 'X-Requested-With': 'cak-ed-web', 'X-Request-Id': crypto.randomUUID() },
        credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000),
      });
      if (response.ok) {
        const envelope = (await response.json()) as Envelope<{ session: { access_token: string; expires_at: string } }>;
        adopt(envelope.data.session.access_token, Date.parse(envelope.data.session.expires_at), true);
        return 'ok';
      }
      if (response.status === 401 || response.status === 403) { token = ''; expiresAt = 0; return 'denied'; }
      return 'unreachable';
    } catch { return 'unreachable'; }
    finally { refreshing = null; }
  })();
  return refreshing;
}

/** Called on page load: borrow a token from another open tab, otherwise use the refresh cookie. */
export async function restoreSession(): Promise<RefreshState> {
  const borrowed = await new Promise<boolean>((resolve) => {
    if (!channel) { resolve(false); return; }
    const timer = window.setTimeout(() => { accepting = null; resolve(false); }, 150);
    accepting = () => { window.clearTimeout(timer); accepting = null; resolve(true); };
    channel.postMessage({ type: 'hello' });
  });
  if (borrowed) return 'ok';
  // No companion flag means there is no cookie to exchange: skip the pointless (and noisy) 401.
  // Inside the side panel's frame the browser sends the cookies but hides them from document.cookie, so there the server is asked.
  if (window.location.pathname !== '/panel' && !document.cookie.split(';').some((part) => part.trim() === 'ce_s=1')) return 'denied';
  return refreshSession();
}

function scheduleKeepAlive(): void {
  window.clearTimeout(keepAliveTimer);
  if (!token) return;
  const wait = Math.max(5_000, expiresAt - Date.now() - RENEW_BEFORE_MS);
  keepAliveTimer = window.setTimeout(() => { void renew(); }, wait);
}

async function renew(): Promise<void> {
  if (!token) return;
  const state = await refreshSession();
  if (state === 'denied') onExpired?.();
  else if (state === 'unreachable') keepAliveTimer = window.setTimeout(() => { void renew(); }, 30_000);
}

// Timers are throttled in background tabs and stop while a phone sleeps, so also check when the app comes back.
const wake = () => { if (token && expiresAt - Date.now() < RENEW_BEFORE_MS) void renew(); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
window.addEventListener('online', wake);

function withRetryAfter(error: ApiError, response: Response): ApiError {
  const seconds = Number(response.headers.get('retry-after'));
  if (response.status === 429 && Number.isFinite(seconds) && seconds > 0) error.retryAfterSeconds = seconds;
  return error;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
type Options = { body?: unknown; /** Berkas biner (mis. video) yang dikirim apa adanya, tanpa JSON. */ raw?: Blob; idempotent?: boolean; idempotencyKey?: string; timeoutMs?: number; anonymous?: boolean; signal?: AbortSignal; /** Reads only: false when the caller has its own fallback (a stored copy) and should not wait for the silent retries. */ retry?: boolean;
  /** When the PIN is asked. By default at the server's refusal; 'first' asks before sending, for a sensitive action that carries a photo; 'never' is for the PIN form itself. */
  stepUp?: 'first' | 'never' };

const stepUp = createStepUpGate({
  refused: (error) => error instanceof ApiError && error.code === 'ELEVATION_REQUIRED',
  cancelled: () => new ApiError('Verifikasi Dibatalkan. Aksi Ini Belum Dijalankan.', 403, 'ELEVATION_CANCELLED'),
});
/** Who shows the PIN question on this page: set at sign-in, null again at sign-out. */
export const onStepUp = (source: StepUpSource | null): void => stepUp.use(source);

function issuesOf(details: unknown): FieldIssue[] {
  if (!Array.isArray(details)) return [];
  const issues: FieldIssue[] = [];
  for (const item of details) {
    if (item && typeof item === 'object' && 'field' in item) {
      const { field, code } = item as { field: unknown; code?: unknown };
      if (typeof field === 'string') issues.push({ field, code: typeof code === 'string' ? code : 'invalid' });
    }
  }
  return issues;
}

/** One call to the API. A sensitive action the server refuses for lack of a PIN asks for it and then carries on, with the same idempotency key. */
export function request<T>(method: Method, path: string, options: Options = {}): Promise<ApiResult<T>> {
  const idempotencyKey = options.idempotencyKey ?? (options.idempotent ? crypto.randomUUID() : undefined);
  const attempt = () => attemptRequest<T>(method, path, options, idempotencyKey);
  return options.stepUp === 'never' ? attempt() : stepUp.run(attempt, path.startsWith('auth/') ? 'account' : 'action', options.stepUp === 'first');
}

async function attemptRequest<T>(method: Method, path: string, options: Options, idempotencyKey: string | undefined): Promise<ApiResult<T>> {
  const send = async (): Promise<Response> => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (options.signal?.aborted) abort();
    options.signal?.addEventListener('abort', abort, { once: true });
    const timer = window.setTimeout(abort, options.timeoutMs ?? 20000);
    const headers: Record<string, string> = { Accept: 'application/json', 'X-Request-Id': crypto.randomUUID() };
    if (token && !options.anonymous) headers.Authorization = 'Bearer ' + token;
    if (options.raw) headers['Content-Type'] = options.raw.type || 'application/octet-stream';
    else if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    try {
      return await fetch('/api/v1/' + path, {
        method, headers, ...(options.raw ? { body: options.raw } : options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        signal: controller.signal, cache: 'no-store',
        // Same-origin only: the refresh cookie is scoped to /api/v1/auth, so ordinary API calls never carry it.
        credentials: 'same-origin', redirect: 'error',
      });
    } finally { window.clearTimeout(timer); options.signal?.removeEventListener('abort', abort); }
  };
  try {
    const hadSession = Boolean(token) && !options.anonymous;
    let response = await send();
    // An expired access token is routine: renew it once and repeat the request with the same idempotency key.
    if (response.status === 401 && hadSession) {
      const state = await refreshSession();
      if (state === 'ok') response = await send();
      else if (state === 'unreachable') throw new ApiError('Tidak dapat terhubung ke layanan. Periksa koneksi Anda lalu coba lagi.', 0, 'NETWORK');
    }
    let envelope: Envelope<T>;
    try { envelope = (await response.json()) as Envelope<T>; }
    catch {
      // While the server restarts, the proxy in front of it answers with a plain page (503); a weak signal can cut an answer off halfway (2xx).
      if (response.status >= 500) throw new ApiError('Layanan sedang dimulai ulang. ' + (method === 'GET' ? 'Halaman ini dimuat lagi otomatis.' : 'Coba lagi sebentar lagi.'), response.status, 'RESTARTING');
      if (response.ok) throw new ApiError('Koneksi terputus saat memuat data. Periksa koneksi Anda lalu coba lagi.', 0, 'NETWORK');
      throw new ApiError('Respons layanan tidak dapat dibaca. Coba lagi nanti.', response.status, 'BAD_RESPONSE');
    }
    if (!response.ok || envelope.error) {
      if (response.status === 401 && hadSession) { token = ''; onExpired?.(); }
      throw withRetryAfter(new ApiError(envelope.error?.message ?? 'Permintaan gagal. Coba lagi nanti.', response.status, envelope.error?.code ?? 'ERROR', issuesOf(envelope.error?.details), envelope.error?.details), response);
    }
    return { data: envelope.data, page: envelope.meta?.page ?? envelope.meta?.pagination ?? null, requestId: envelope.meta?.request_id ?? null };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') throw new ApiError('Waktu tunggu habis. Periksa koneksi Anda lalu coba lagi.', 0, 'TIMEOUT');
    throw new ApiError('Tidak dapat terhubung ke layanan. Periksa koneksi Anda lalu coba lagi.', 0, 'NETWORK');
  }
}

/** The request got no real answer: no signal, too slow, or the server is restarting. Stored data and the offline queue take over then. */
export const isUnreachable = (error: unknown): boolean => error instanceof ApiError && ['NETWORK', 'TIMEOUT', 'RESTARTING'].includes(error.code);

const RETRY_WAITS_MS = [1_500, 4_000];
const isOutage = (error: unknown): boolean => isUnreachable(error) || (error instanceof ApiError && [502, 503, 504].includes(error.status));

/** Reading is safe to repeat: a short outage (server restart, a lost signal) is retried silently before the screen reports it. */
async function repeated<T>(send: () => Promise<ApiResult<T>>, options: Options): Promise<ApiResult<T>> {
  for (let attempt = 0; ; attempt += 1) {
    try { return await send(); } catch (error) {
      if (!isOutage(error)) throw error;
      const wait = RETRY_WAITS_MS[attempt];
      const again = options.retry !== false && wait !== undefined && navigator.onLine && (error as ApiError).code !== 'TIMEOUT' && !options.signal?.aborted;
      if (!again) { watchForReturn(); throw error; }
      await new Promise((resolve) => { window.setTimeout(resolve, wait); });
    }
  }
}

export const get = <T>(path: string, options: Options = {}) => repeated(() => request<T>('GET', path, options), options);
/** A POST that changes nothing (it signs a link, for example) is repeated like a read. */
export const ask = <T>(path: string, body: unknown = {}, options: Options = {}) => repeated(() => request<T>('POST', path, { ...options, body }), options);

/** Fired on `window` once the service answers again after an outage; screens showing "Gagal Memuat" then load themselves (errorState). */
export const SERVICE_BACK_EVENT = 'ce-service-back';
const PROBE_MS = 4_000;
let probing = false;
let probeDelay = PROBE_MS;
let lastBackAt = 0;
function watchForReturn(): void {
  if (probing) return;
  probing = true;
  // An endpoint that keeps failing while the server is up must not make its screen reload every few seconds.
  probeDelay = Date.now() - lastBackAt < 2 * 60_000 ? Math.min(probeDelay * 2, 60_000) : PROBE_MS;
  const probe = async (): Promise<void> => {
    let up = false;
    if (navigator.onLine && document.visibilityState === 'visible') up = await fetch('/api/v1/health/live', { cache: 'no-store' }).then((response) => response.ok, () => false);
    if (!up) { window.setTimeout(() => { void probe(); }, PROBE_MS); return; }
    probing = false;
    lastBackAt = Date.now();
    window.dispatchEvent(new Event(SERVICE_BACK_EVENT));
  };
  window.setTimeout(() => { void probe(); }, probeDelay);
}

export const post = <T>(path: string, body: unknown = {}, options: Options = {}) => request<T>('POST', path, { ...options, body });
export const patch = <T>(path: string, body: unknown = {}, options: Options = {}) => request<T>('PATCH', path, { ...options, body });
export const put = <T>(path: string, body: unknown = {}, options: Options = {}) => request<T>('PUT', path, { ...options, body });
export const del = <T>(path: string, options: Options = {}) => request<T>('DELETE', path, options);

/** Authenticated binary download (private documents); the caller owns the returned object URL. */
/** The bytes of a private file. Read them here, never from a blob: URL again: the page's CSP (connect-src 'self') refuses that request. */
export async function getFileBlob(path: string): Promise<Blob> {
  if (!token) throw new ApiError('Sesi diperlukan.', 401, 'UNAUTHENTICATED');
  const fetchFile = () => fetch('/api/v1/' + path, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', credentials: 'same-origin', redirect: 'error' });
  let response = await fetchFile();
  if (response.status === 401 && (await refreshSession()) === 'ok') response = await fetchFile();
  if (response.status === 401) onExpired?.();
  if (!response.ok) throw withRetryAfter(new ApiError('Berkas tidak dapat dimuat.', response.status, 'FILE_UNAVAILABLE'), response);
  return response.blob();
}

const objectTypes = new Map<string, string>();

export async function getObjectUrl(path: string): Promise<string> {
  const blob = await getFileBlob(path);
  const url = URL.createObjectURL(blob);
  objectTypes.set(url, blob.type);
  return url;
}

/** The media type of a URL made by getObjectUrl; empty for any other address. */
export const objectType = (url: string): string => objectTypes.get(url) ?? '';

/** Saves an authenticated file (Excel, CSV, JPG) under the given name; the bearer token is sent like any other call. */
export async function downloadFile(path: string, filename: string): Promise<void> {
  const url = await getObjectUrl(path);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// Short-lived in-memory cache for public, read-only lists (marketplace). It stores the promise, so a prefetch that is
// still running is shared with the tap that follows it, and a page switch shows the list at once instead of waiting for
// a round trip on a slow mobile connection. Failed calls are never cached. Never use it for personal or money data.
const publicCache = new Map<string, { at: number; value: Promise<ApiResult<unknown>> }>();
export function cachedGet<T>(path: string, ttlMs = 45_000): Promise<ApiResult<T>> {
  const hit = publicCache.get(path);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as Promise<ApiResult<T>>;
  const value = get<T>(path, { anonymous: true });
  publicCache.set(path, { at: Date.now(), value });
  value.catch(() => { if (publicCache.get(path)?.value === value) publicCache.delete(path); });
  return value;
}
/** Warms the cache in the background; errors are ignored (the real tap will retry and show them). */
export function prefetch(paths: string[]): void {
  const run = () => { for (const path of paths) cachedGet(path).catch(() => undefined); };
  const idle = (window as { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
  if (idle) idle.call(window, run, { timeout: 2000 }); else window.setTimeout(run, 300);
}
