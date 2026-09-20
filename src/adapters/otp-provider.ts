export type OtpProvider = { sendCode(to: string, code: string, correlationId: string): Promise<void> };
export class ProviderError extends Error { readonly code = 'PROVIDER_ERROR'; constructor(message = 'OTP provider unavailable') { super(message); } }
export function createOtpProvider(config: { otpProviderUrl?: string; otpProviderToken?: string; nodeEnv: string }): OtpProvider {
  if (!config.otpProviderUrl || !config.otpProviderToken) return { async sendCode() { throw new ProviderError(); } };
  return { async sendCode(to, code, correlationId) {
    const response = await fetch(config.otpProviderUrl!, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${config.otpProviderToken!}`, 'x-correlation-id': correlationId }, body: JSON.stringify({ to, code }) });
    if (!response.ok) throw new ProviderError();
  } };
}
