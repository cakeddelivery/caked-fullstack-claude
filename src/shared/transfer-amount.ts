/**
 * Mencari nominal pada teks hasil OCR bukti transfer top-up (Cak Ed, 29 Des 2026). Hasilnya hanya membantu driver dan admin: tidak pernah menolak
 * top-up. Cocok bila nominal yang harus dibayar tertulis di bukti; biaya admin diabaikan, juga saat bukti hanya menulis total debitnya.
 */
export type TransferReading = { amount: number | null };
export type ProofCheck = 'MATCH' | 'DIFFERENT' | 'UNREAD';

const MAX_AMOUNT = 100_000_000;
const MONEY = /(?<![\p{L}\d.,:/-])(?:(rp|idr)[\s.:]*)?(\d{1,3}(?:[.,]\s?\d{3})+|\d{4,8})(?:[.,]\d{2})?(?![\p{L}\d:/]|[.,]\d|-\d)/giu;
const FEE = /biaya|admin|\bfee\b|ongkos|materai/i;
const BALANCE = /saldo|\bsisa\b|limit|poin|cashback|promo|diskon/i;
const NOMINAL = /nominal|jumlah|transfer|pembayaran|bayar/i;
const TOTAL = /t[o0]ta[l1i]/i;

type Token = { value: number; marked: boolean; label: string };

/** Huruf yang mirip angka diperbaiki hanya di belakang "Rp"; tanda minus mutasi ("-Rp50.236") dibuang. */
const clean = (line: string): string => line
  .replace(/[-−–+]\s*(?=(?:rp|idr)\b|(?:rp|idr)\d)/gi, ' ')
  .replace(/\b(rp|idr)([\s.:]*)([\dOoSsIl|B][\dOoSsIl|B.,]*)/gi, (_all, unit: string, gap: string, digits: string) => unit + gap + digits.replace(/[Oo]/g, '0').replace(/[Ss]/g, '5').replace(/[Il|]/g, '1').replace(/B/g, '8'));

function tokensOf(lines: readonly string[]): Token[] {
  const tokens: Token[] = [];
  let above = '';
  for (const raw of lines) {
    const line = clean(raw);
    const found = [...line.matchAll(MONEY)];
    const words = line.replace(MONEY, ' ').replace(/[^\p{L}\s]/gu, ' ').trim();
    // Banyak aplikasi menulis keterangannya di baris atas dan nominalnya di baris bawah.
    const label = /\p{L}{3}/u.test(words) ? words : above;
    for (const match of found) {
      const digits = match[2]!.replace(/\D/g, '');
      if (digits.startsWith('0')) continue;
      const value = Number(digits);
      if (value <= MAX_AMOUNT) tokens.push({ value, marked: Boolean(match[1]) || /[.,]/.test(match[2]!), label });
    }
    if (!found.length) above = words;
    else if (label === above) above = '';
  }
  return tokens;
}

/** Nominal transfer yang tertulis di bukti; `expected` dikembalikan bila memang ada di sana. null = tidak terbaca. */
export function readTransferAmount(lines: readonly string[], expected: number): TransferReading {
  const tokens = tokensOf(lines);
  const fee = tokens.find((token) => FEE.test(token.label) && !TOTAL.test(token.label) && token.marked && token.value < 25_000)?.value ?? 0;
  const paid = tokens.filter((token) => !BALANCE.test(token.label) && !(FEE.test(token.label) && !TOTAL.test(token.label)));
  if (paid.some((token) => token.value === expected || (fee > 0 && token.marked && token.value - fee === expected))) return { amount: expected };
  const marked = paid.filter((token) => token.marked && token.value >= 1000);
  const total = marked.find((token) => TOTAL.test(token.label));
  const nominal = marked.find((token) => NOMINAL.test(token.label) && !TOTAL.test(token.label));
  if (nominal) return { amount: nominal.value };
  if (total) return { amount: total.value > fee ? total.value - fee : total.value };
  return { amount: marked.length ? Math.max(...marked.map((token) => token.value)) : null };
}

export const proofCheckOf = (amount: number | null, expected: number): ProofCheck => (amount === null ? 'UNREAD' : amount === expected ? 'MATCH' : 'DIFFERENT');
