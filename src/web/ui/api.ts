export type FieldIssue = { field: string; code: string };
export type PageInfo = { limit: number; next_cursor: string | null; has_more: boolean };
type Envelope<T> = { data: T; meta?: { request_id?: string; page?: PageInfo }; error?: { code?: string; message?: string; details?: unknown } };
export type ApiResult<T> = { data: T; page: PageInfo | null; requestId: string | null };

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly issues: FieldIssue[] = []) { super(message); }
}

// Credentials live only in this module's memory: never in storage, cookies or URLs.
let token = '';
let onExpired: (() => void) | null = null;

export const credentials = {
  get token(): string { return token; },
  set(value: string): void { token = value; },
  clear(): void { token = ''; },
};
export function onSessionExpired(handler: () => void): void { onExpired = handler; }

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
type Options = { body?: unknown; idempotent?: boolean; idempotencyKey?: string; timeoutMs?: number; anonymous?: boolean };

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

export async function request<T>(method: Method, path: string, options: Options = {}): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), options.timeoutMs ?? 20000);
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Request-Id': crypto.randomUUID() };
  if (token && !options.anonymous) headers.Authorization = 'Bearer ' + token;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  else if (options.idempotent) headers['Idempotency-Key'] = crypto.randomUUID();
  try {
    const response = await fetch('/api/v1/' + path, {
      method,
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    });
    let envelope: Envelope<T>;
    try { envelope = (await response.json()) as Envelope<T>; }
    catch { throw new ApiError('Respons layanan tidak dapat dibaca. Coba lagi nanti.', response.status, 'BAD_RESPONSE'); }
    if (!response.ok || envelope.error) {
      if (response.status === 401 && token && !options.anonymous) onExpired?.();
      throw new ApiError(envelope.error?.message ?? 'Permintaan gagal. Coba lagi nanti.', response.status, envelope.error?.code ?? 'ERROR', issuesOf(envelope.error?.details));
    }
    return { data: envelope.data, page: envelope.meta?.page ?? null, requestId: envelope.meta?.request_id ?? null };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') throw new ApiError('Waktu tunggu habis. Periksa koneksi Anda lalu coba lagi.', 0, 'TIMEOUT');
    throw new ApiError('Tidak dapat terhubung ke layanan. Periksa koneksi Anda lalu coba lagi.', 0, 'NETWORK');
  } finally { window.clearTimeout(timer); }
}

export const get = <T>(path: string, options: Options = {}) => request<T>('GET', path, options);
export const post = <T>(path: string, body: unknown = {}, options: Options = {}) => request<T>('POST', path, { ...options, body });
export const patch = <T>(path: string, body: unknown = {}, options: Options = {}) => request<T>('PATCH', path, { ...options, body });
export const put = <T>(path: string, body: unknown = {}, options: Options = {}) => request<T>('PUT', path, { ...options, body });

/** Authenticated binary download (private documents); the caller owns the returned object URL. */
export async function getObjectUrl(path: string): Promise<string> {
  if (!token) throw new ApiError('Sesi diperlukan.', 401, 'UNAUTHENTICATED');
  const response = await fetch('/api/v1/' + path, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', credentials: 'omit', redirect: 'error' });
  if (response.status === 401) onExpired?.();
  if (!response.ok) throw new ApiError('Berkas tidak dapat dimuat.', response.status, 'FILE_UNAVAILABLE');
  return URL.createObjectURL(await response.blob());
}
