import { createHash, createHmac, randomBytes, randomInt, scrypt as nodeScrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(nodeScrypt);
export const hashToken = (value: string, secret: string) => createHmac('sha256', secret).update(value).digest('hex');
export const requestId = (value?: string) => value && /^[A-Za-z0-9._-]{8,128}$/.test(value) ? value : `req_${randomBytes(12).toString('hex')}`;
export const otpCode = () => randomInt(100000, 1000000).toString();
export async function hashSecret(value: string): Promise<string> { const salt = randomBytes(16); const derived = await scrypt(value, salt, 64) as Buffer; return `${salt.toString('hex')}:${derived.toString('hex')}`; }
export async function verifySecret(value: string, encoded: string): Promise<boolean> { const [saltHex, digestHex] = encoded.split(':'); if (!saltHex || !digestHex) return false; const digest = await scrypt(value, Buffer.from(saltHex, 'hex'), 64) as Buffer; const expected = Buffer.from(digestHex, 'hex'); return expected.length === digest.length && timingSafeEqual(expected, digest); }
export const safeHash = (value: string) => createHash('sha256').update(value).digest('hex');
export function normalizeWhatsapp(value: string): string { const compact = value.trim().replace(/[\s()-]/g, ''); if (compact.startsWith('00')) return `+${compact.slice(2)}`; if (compact.startsWith('0')) return `+62${compact.slice(1)}`; return compact.startsWith('+') ? compact : `+${compact}`; }
