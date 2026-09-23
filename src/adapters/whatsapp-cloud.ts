import { type MessageSender, MessageError } from './messaging.js';

const GRAPH_VERSION = 'v21.0';
const GRAPH_BASE = 'https://graph.facebook.com/' + GRAPH_VERSION;

/**
 * Meta WhatsApp Business Platform (official Cloud API), hand-rolled fetch calls, no SDK — mirrors createFonnteSender.
 * Second notification provider alongside Fonnte, selectable in Pengaturan; does not touch OTP delivery.
 *
 * Policy note: Meta requires a pre-approved message TEMPLATE to start a conversation outside the 24-hour window
 * since the customer's last message. Free-form text (used here) only works inside an active 24h session. This is
 * fine for the testing phase (Owner sends manually within that window) but must be revisited before production use.
 */
export function createWhatsAppCloudSender(options: { accessToken: string; phoneNumberId: string; fetcher?: typeof fetch; baseUrl?: string }): MessageSender {
  const fetcher = options.fetcher ?? fetch;
  const url = (options.baseUrl ?? GRAPH_BASE) + '/' + options.phoneNumberId + '/messages';
  return {
    enabled: true,
    async sendText(to, message) {
      const target = to.replace(/^\+/, '');
      if (!/^\d{8,15}$/.test(target)) throw new MessageError('INVALID_TARGET', 'Nomor tujuan tidak valid.');
      let response: Response;
      try {
        response = await fetcher(url, {
          method: 'POST',
          headers: { authorization: 'Bearer ' + options.accessToken, 'content-type': 'application/json' },
          body: JSON.stringify({ messaging_product: 'whatsapp', to: target, type: 'text', text: { body: message } }),
          signal: AbortSignal.timeout(15_000),
        });
      } catch (error) {
        throw new MessageError(error instanceof DOMException && error.name === 'TimeoutError' ? 'TIMEOUT' : 'PROVIDER_ERROR', 'WhatsApp resmi tidak dapat dihubungi.');
      }
      if (response.ok) return;
      const body = (await response.json().catch(() => null)) as { error?: { message?: unknown } } | null;
      throw new MessageError('REJECTED', 'WhatsApp resmi menolak pesan' + (typeof body?.error?.message === 'string' ? ': ' + body.error.message.slice(0, 120) : ` (HTTP ${response.status}).`));
    },
  };
}

export type CloudNumberCheck = { valid: boolean; displayName: string | null; displayNumber: string | null; message: string };

/** Verifies an access token + phone number ID pair before saving, mirroring checkFonnteDevice. */
export async function checkWhatsAppCloudNumber(accessToken: string, phoneNumberId: string, options: { fetcher?: typeof fetch; baseUrl?: string } = {}): Promise<CloudNumberCheck> {
  const fetcher = options.fetcher ?? fetch;
  const url = (options.baseUrl ?? GRAPH_BASE) + '/' + phoneNumberId + '?fields=verified_name,display_phone_number';
  let response: Response;
  try {
    response = await fetcher(url, { headers: { authorization: 'Bearer ' + accessToken }, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new MessageError('PROVIDER_ERROR', 'WhatsApp resmi tidak dapat dihubungi. Periksa koneksi internet server.');
  }
  const body = (await response.json().catch(() => null)) as { verified_name?: unknown; display_phone_number?: unknown; error?: { message?: unknown } } | null;
  if (!response.ok || !body || body.error) {
    return { valid: false, displayName: null, displayNumber: null, message: 'Access Token atau Phone Number ID ditolak' + (typeof body?.error?.message === 'string' ? ': ' + body.error.message.slice(0, 120) : '.') };
  }
  return {
    valid: true, displayName: typeof body.verified_name === 'string' ? body.verified_name.slice(0, 80) : null, displayNumber: typeof body.display_phone_number === 'string' ? body.display_phone_number.slice(0, 20) : null,
    message: 'Access Token dan Phone Number ID valid.',
  };
}
