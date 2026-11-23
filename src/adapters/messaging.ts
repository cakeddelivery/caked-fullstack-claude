/** Outgoing WhatsApp text messages. One interface so the provider (Fonnte today, an official API later) can change without touching callers. */
export interface MessageSender {
  readonly enabled: boolean;
  /** `to` is E.164 (+62...). Throws MessageError when the provider does not accept the message. */
  sendText(to: string, message: string, attachment?: MessageAttachment): Promise<void>;
}

/** A picture sent together with the text (Fonnte: uploaded as the message's file, so no public link to the picture ever exists). */
export type MessageAttachment = { bytes: Buffer; mimeType: string; filename: string };

export class MessageError extends Error {
  constructor(readonly code: 'DISABLED' | 'TIMEOUT' | 'PROVIDER_ERROR' | 'REJECTED' | 'INVALID_TARGET', message: string) { super(message); }
}

export const disabledSender: MessageSender = {
  enabled: false,
  async sendText() { throw new MessageError('DISABLED', 'Pengiriman WhatsApp belum dikonfigurasi.'); },
};

/**
 * Fonnte (https://docs.fonnte.com). The token belongs to one connected WhatsApp device and is sent as-is in the Authorization header.
 * Fonnte answers HTTP 200 even when it refuses a message (device disconnected, quota, bad number), so the JSON `status` flag decides success.
 */
export function createFonnteSender(options: { token: string; fetcher?: typeof fetch; baseUrl?: string }): MessageSender {
  const fetcher = options.fetcher ?? fetch;
  const url = (options.baseUrl ?? 'https://api.fonnte.com') + '/send';
  return {
    enabled: true,
    async sendText(to, message, attachment) {
      const target = to.replace(/^\+/, '');
      if (!/^\d{8,15}$/.test(target)) throw new MessageError('INVALID_TARGET', 'Nomor tujuan tidak valid.');
      let response: Response;
      try {
        // With a picture the request is multipart (Fonnte `file`) and the text becomes the caption; the fetch call sets the multipart boundary itself.
        const form = attachment ? new FormData() : null;
        if (form && attachment) {
          form.set('target', target); form.set('message', message); form.set('countryCode', '62');
          form.set('file', new Blob([new Uint8Array(attachment.bytes)], { type: attachment.mimeType }), attachment.filename);
        }
        response = await fetcher(url, {
          method: 'POST',
          headers: form ? { authorization: options.token } : { authorization: options.token, 'content-type': 'application/x-www-form-urlencoded' },
          body: form ?? new URLSearchParams({ target, message, countryCode: '62' }).toString(),
          signal: AbortSignal.timeout(attachment ? 30_000 : 15_000),
        });
      } catch (error) {
        throw new MessageError(error instanceof DOMException && error.name === 'TimeoutError' ? 'TIMEOUT' : 'PROVIDER_ERROR', 'Fonnte tidak dapat dihubungi.');
      }
      if (!response.ok) throw new MessageError('PROVIDER_ERROR', 'Fonnte menjawab HTTP ' + response.status + '.');
      const body = (await response.json().catch(() => null)) as { status?: unknown; reason?: unknown } | null;
      if (!body || body.status !== true) throw new MessageError('REJECTED', 'Fonnte menolak pesan' + (typeof body?.reason === 'string' ? ': ' + body.reason.slice(0, 120) : '.'));
    },
  };
}

/** The sender the running server should use, given its configuration. */
export function senderFromConfig(config: { otpProvider?: 'generic' | 'fonnte' | undefined; fonnteToken?: string | undefined }): MessageSender {
  return config.otpProvider === 'fonnte' && config.fonnteToken ? createFonnteSender({ token: config.fonnteToken }) : disabledSender;
}

/** Subscription facts Fonnte reports next to the device (package name, remaining quota, expiry date); each is null when Fonnte omits it. */
export type FonnteSubscription = { package: string | null; quota: number | null; expires_on: string | null };
export type DeviceCheck = { valid: boolean; connected: boolean; name: string | null; number: string | null; message: string; subscription?: FonnteSubscription };

/** Fonnte writes the expiry as a date string ("2026-12-01" or "01 December 2026") or a unix timestamp; anything else is ignored. */
export function parseFonnteExpiry(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) { const date = new Date(value < 1e11 ? value * 1000 : value); return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10); }
  if (typeof value !== 'string' || !value.trim()) return null;
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  if (iso) return iso[1]!;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

/** Asks Fonnte about the device behind a token: whether the token is accepted and whether the WhatsApp number is currently linked. */
export async function checkFonnteDevice(token: string, options: { fetcher?: typeof fetch; baseUrl?: string } = {}): Promise<DeviceCheck> {
  const fetcher = options.fetcher ?? fetch;
  let response: Response;
  try {
    response = await fetcher((options.baseUrl ?? 'https://api.fonnte.com') + '/device', { method: 'POST', headers: { authorization: token }, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new MessageError('PROVIDER_ERROR', 'Fonnte tidak dapat dihubungi. Periksa koneksi internet server.');
  }
  if (!response.ok) throw new MessageError('PROVIDER_ERROR', 'Fonnte menjawab HTTP ' + response.status + '.');
  const body = (await response.json().catch(() => null)) as { status?: unknown; reason?: unknown; device?: unknown; name?: unknown; device_status?: unknown; quota?: unknown; package?: unknown; expired?: unknown } | null;
  if (!body || body.status !== true) return { valid: false, connected: false, name: null, number: null, message: 'Token ditolak Fonnte' + (typeof body?.reason === 'string' ? ': ' + body.reason.slice(0, 120) : '.') };
  const connected = typeof body.device_status === 'string' && body.device_status.toLowerCase() === 'connect';
  const quota = Number(body.quota);
  const subscription: FonnteSubscription = { package: typeof body.package === 'string' ? body.package.slice(0, 40) : null, quota: body.quota !== undefined && body.quota !== null && body.quota !== '' && Number.isFinite(quota) ? quota : null, expires_on: parseFonnteExpiry(body.expired) };
  return {
    valid: true, connected, subscription, name: typeof body.name === 'string' ? body.name.slice(0, 80) : null, number: typeof body.device === 'string' ? body.device.slice(0, 20) : null,
    message: connected ? 'Token valid dan perangkat WhatsApp terhubung.' : 'Token valid, tetapi perangkat WhatsApp belum terhubung di Fonnte. Sambungkan dulu dengan memindai kode QR di dasbor Fonnte.',
  };
}
