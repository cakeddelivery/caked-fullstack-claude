/** Outgoing WhatsApp text messages. One interface so the provider (Fonnte today, an official API later) can change without touching callers. */
export interface MessageSender {
  readonly enabled: boolean;
  /** `to` is E.164 (+62...). Throws MessageError when the provider does not accept the message. */
  sendText(to: string, message: string): Promise<void>;
}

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
    async sendText(to, message) {
      const target = to.replace(/^\+/, '');
      if (!/^\d{8,15}$/.test(target)) throw new MessageError('INVALID_TARGET', 'Nomor tujuan tidak valid.');
      let response: Response;
      try {
        response = await fetcher(url, {
          method: 'POST',
          headers: { authorization: options.token, 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ target, message, countryCode: '62' }).toString(),
          signal: AbortSignal.timeout(15_000),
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
