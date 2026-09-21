import { createFonnteSender, MessageError } from './messaging.js';

export type OtpProvider = { sendCode(to: string, code: string, correlationId: string): Promise<void> };
export class ProviderError extends Error { readonly code = 'PROVIDER_ERROR'; constructor(message = 'OTP provider unavailable') { super(message); } }

type OtpConfig = { otpProvider?: 'generic' | 'fonnte' | undefined; fonnteToken?: string | undefined; otpProviderUrl?: string | undefined; otpProviderToken?: string | undefined; nodeEnv: string };

/** True when some provider can actually deliver a code. Callers use this to fail fast instead of creating a challenge nobody can receive. */
export function otpProviderReady(config: OtpConfig): boolean {
  if (config.otpProvider === 'fonnte') return Boolean(config.fonnteToken);
  if (!config.otpProviderUrl || !config.otpProviderToken) return false;
  return config.nodeEnv !== 'production' || config.otpProviderUrl.startsWith('https://');
}

export const otpMessage = (code: string): string =>
  'Kode OTP Cak Ed Anda: ' + code + '\nBerlaku beberapa menit. JANGAN bagikan kode ini kepada siapa pun, termasuk yang mengaku dari Cak Ed.';

export function createOtpProvider(config: OtpConfig, options: { fetcher?: typeof fetch } = {}): OtpProvider {
  if (config.otpProvider === 'fonnte' && config.fonnteToken) {
    const sender = createFonnteSender({ token: config.fonnteToken, ...(options.fetcher ? { fetcher: options.fetcher } : {}) });
    return {
      async sendCode(to, code) {
        try { await sender.sendText(to, otpMessage(code)); }
        catch (error) { throw new ProviderError(error instanceof MessageError ? error.code : undefined); }
      },
    };
  }
  if (!config.otpProviderUrl || !config.otpProviderToken) return { async sendCode() { throw new ProviderError(); } };
  const fetcher = options.fetcher ?? fetch;
  return { async sendCode(to, code, correlationId) {
    const response = await fetcher(config.otpProviderUrl!, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${config.otpProviderToken!}`, 'x-correlation-id': correlationId }, body: JSON.stringify({ to, code }) });
    if (!response.ok) throw new ProviderError();
  } };
}

/** Lets the OTP flows pick up a provider token saved in Settings without a restart. */
export type LiveOtpConfig = { otpConfig(): Promise<OtpConfig> };
