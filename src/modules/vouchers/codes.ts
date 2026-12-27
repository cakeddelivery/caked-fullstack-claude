import { randomInt } from 'node:crypto';
import { z } from 'zod';

// Voucher Potongan Ongkir (Cak Ed, 20 Des 2026): a personal voucher code is 6 characters of letters and digits, without the ones that
// look alike (O/0, I/1, L). 31 symbols give about 887 million codes, so a code cannot be guessed even with thousands of vouchers open.
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LENGTH = 6;
/** The Finance Admin may create a batch up to this total (amount x quota); a bigger one waits for the Owner (Cak Ed, 20 Des 2026). */
export const FINANCE_DAILY_LIMIT = 500_000;
export const VOUCHER_RULE_CODE = 'VOUCHER_ONGKIR';
export const VOUCHER_SERVICES = ['ED_FOOD', 'ED_SHOP', 'ED_SEND', 'ED_BIKE', 'ED_CAR', 'ED_RANDOM', 'ED_CASH'] as const;

export function generateCode(): string {
  let code = '';
  for (let index = 0; index < CODE_LENGTH; index += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

/** What a customer types or a link carries, reduced to the stored form: upper case, letters and digits only. */
export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** A promo code chosen by the admin, for example BARU5K. */
export const publicCodeSchema = z.string().trim().transform(normalizeCode).pipe(z.string().min(4).max(12));

/** When a saved voucher stops working: the earlier of "N days after saving" and the fixed end date. */
export function expiryOf(batch: { validityDays: number | null; validUntil: Date | null }, savedAt: Date): Date {
  const byDays = batch.validityDays ? new Date(savedAt.getTime() + batch.validityDays * 86_400_000) : null;
  const candidates = [byDays, batch.validUntil].filter((value): value is Date => value !== null);
  return new Date(Math.min(...candidates.map((value) => value.getTime())));
}

/** A voucher with a service list only works for those services; no list means every service. */
export function serviceAllowed(services: readonly string[] | null | undefined, serviceCode: string | null | undefined): boolean {
  if (!services || services.length === 0) return true;
  return serviceCode ? services.includes(serviceCode) : false;
}
