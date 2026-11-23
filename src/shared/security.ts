import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, scrypt as nodeScrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { stripPhoneNoise } from './phone-clean.js';
const scrypt = promisify(nodeScrypt);
export const hashToken = (value: string, secret: string) => createHmac('sha256', secret).update(value).digest('hex');
export const requestId = (value?: string) => value && /^[A-Za-z0-9._-]{8,128}$/.test(value) ? value : `req_${randomBytes(12).toString('hex')}`;
export const otpCode = () => randomInt(100000, 1000000).toString();
export async function hashSecret(value: string): Promise<string> { const salt = randomBytes(16); const derived = await scrypt(value, salt, 64) as Buffer; return `${salt.toString('hex')}:${derived.toString('hex')}`; }
export async function verifySecret(value: string, encoded: string): Promise<boolean> { const [saltHex, digestHex] = encoded.split(':'); if (!saltHex || !digestHex) return false; const digest = await scrypt(value, Buffer.from(saltHex, 'hex'), 64) as Buffer; const expected = Buffer.from(digestHex, 'hex'); return expected.length === digest.length && timingSafeEqual(expected, digest); }
export const safeHash = (value: string) => createHash('sha256').update(value).digest('hex');
export function normalizeWhatsapp(value: string): string { const compact = stripPhoneNoise(value); if (compact.startsWith('00')) return `+${compact.slice(2)}`; if (compact.startsWith('0')) return `+62${compact.slice(1)}`; return compact.startsWith('+') ? compact : `+${compact}`; }

/**
 * A typed search fragment reshaped into the digits a stored `+62...` number would contain — a nomor WhatsApp
 * typed in local form (0812...) never matches the stored +62 form as a raw substring (Owner audit 12 Okt 2026).
 * Returns null when there aren't enough digits to be worth searching on.
 */
export function phoneSearchDigits(raw: string, minLength = 3): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < minLength) return null;
  return digits.startsWith('0') ? '62' + digits.slice(1) : digits;
}

/**
 * Reversible protection for values the server must be able to read back later (for example the customer portal token,
 * which is re-sent in the invoice message). AES-256-GCM with a key derived from the server secret: a database leak alone reveals nothing.
 */
const sealKey = (secret: string, purpose: string): Buffer => createHash('sha256').update(purpose + ':' + secret).digest();
export function sealValue(value: string, secret: string, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', sealKey(secret, purpose), iv);
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString('base64url')).join('.');
}
export function openValue(sealed: string, secret: string, purpose: string): string | null {
  try {
    const [iv, tag, body] = sealed.split('.').map((part) => Buffer.from(part, 'base64url'));
    if (!iv || !tag || !body) return null;
    const decipher = createDecipheriv('aes-256-gcm', sealKey(secret, purpose), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch { return null; }
}
