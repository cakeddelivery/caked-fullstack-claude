/** Outgoing transactional email (OTP login/step-up for Admin/Driver). One interface so the provider can change without touching callers. */
export interface EmailSender {
  readonly enabled: boolean;
  sendEmail(to: string, subject: string, text: string): Promise<void>;
}

export class EmailError extends Error {
  constructor(readonly code: 'DISABLED' | 'TIMEOUT' | 'PROVIDER_ERROR' | 'REJECTED' | 'INVALID_TARGET', message: string) { super(message); }
}

export const disabledEmailSender: EmailSender = {
  enabled: false,
  async sendEmail() { throw new EmailError('DISABLED', 'Pengiriman email belum dikonfigurasi.'); },
};

/** Resend (https://resend.com/docs/api-reference/emails/send-email): a single HTTPS POST, no SDK. */
export function createResendSender(options: { apiKey: string; from: string; fetcher?: typeof fetch; baseUrl?: string }): EmailSender {
  const fetcher = options.fetcher ?? fetch;
  const url = (options.baseUrl ?? 'https://api.resend.com') + '/emails';
  return {
    enabled: true,
    async sendEmail(to, subject, text) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new EmailError('INVALID_TARGET', 'Alamat email tujuan tidak valid.');
      let response: Response;
      try {
        response = await fetcher(url, {
          method: 'POST',
          headers: { authorization: 'Bearer ' + options.apiKey, 'content-type': 'application/json' },
          body: JSON.stringify({ from: options.from, to: [to], subject, text }),
          signal: AbortSignal.timeout(15_000),
        });
      } catch (error) {
        throw new EmailError(error instanceof DOMException && error.name === 'TimeoutError' ? 'TIMEOUT' : 'PROVIDER_ERROR', 'Penyedia email tidak dapat dihubungi.');
      }
      if (response.ok) return;
      const body = (await response.json().catch(() => null)) as { message?: unknown } | null;
      throw new EmailError('REJECTED', 'Penyedia email menolak pesan' + (typeof body?.message === 'string' ? ': ' + body.message.slice(0, 120) : ` (HTTP ${response.status}).`));
    },
  };
}

export function senderFromConfig(config: { emailProvider?: 'resend' | undefined; resendApiKey?: string | undefined; emailFrom?: string | undefined }, options: { fetcher?: typeof fetch } = {}): EmailSender {
  return config.emailProvider === 'resend' && config.resendApiKey && config.emailFrom
    ? createResendSender({ apiKey: config.resendApiKey, from: config.emailFrom, ...(options.fetcher ? { fetcher: options.fetcher } : {}) })
    : disabledEmailSender;
}

export const otpEmailText = (code: string): string =>
  'Kode OTP Cak Ed Anda: ' + code + '\nBerlaku beberapa menit. JANGAN bagikan kode ini kepada siapa pun, termasuk yang mengaku dari Cak Ed.';
