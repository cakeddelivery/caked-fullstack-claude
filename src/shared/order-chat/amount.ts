/** Nominal rupiah yang ditulis di chat: "63rb", "63.000", "Rp 1,2jt". Total pembelian hanya diakui bila memang disebut sebagai total. */
const AMOUNT = String.raw`(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{4,8}|\d{1,3}(?:[.,]\d{1,2})?)\s*(rb|rbu|ribu|ribuan|rebu|k|jt|juta)?(?:\s*,-)?`;
const WHOLE = new RegExp('^\\s*' + AMOUNT + '\\s*$', 'i');
const MAX = 100_000_000;

export function readAmount(value: string): number | null {
  const match = WHOLE.exec(value);
  if (!match) return null;
  const grouped = /^\d{1,3}(?:[.,]\d{3})+$/.test(match[1]!);
  const unit = match[2]?.toLowerCase() ?? '';
  const number = grouped ? Number(match[1]!.replace(/[.,]/g, '')) : Number(match[1]!.replace(',', '.'));
  const amount = Math.round(number * (unit.startsWith('j') ? 1_000_000 : unit ? 1_000 : 1));
  // Angka kecil tanpa satuan adalah jumlah barang, bukan rupiah; angka berawalan nol adalah nomor.
  if (/^0/.test(match[1]!) || amount < 1_000 || amount > MAX) return null;
  return amount;
}

/** Uang parkir: paling banyak Rp50.000, sama seperti batas di form. */
export function readParking(value: string): number | null {
  const amount = readAmount(value.trim().replace(/[.,]+$/, ''));
  return amount !== null && amount <= 50_000 ? amount : null;
}

const TOTAL = new RegExp(String.raw`\b(?:(?:sub\s*)?total(?:\s*(?:nya|e))?(?:\s+(?:belanja(?:an)?(?:nya)?|harga(?:nya)?|semua(?:nya)?|pembelian|pesanan))?|harga\s+total(?:nya)?|jumlah(?:nya)?\s+semua(?:nya)?|(?:nota|belanja|belanjaan)(?:nya|ne)|habis(?:nya)?)\s*(?::|=|jadi|sekitar|kira(?:-|\s)?kira|kira2|kurang\s+lebih|max|maks(?:imal)?|±|~)?\s*(` + AMOUNT + ')(?![\\d])', 'gi');

export type PurchaseTotal = { amount: number; start: number; end: number };

/** Total belanja yang disebut pelanggan. Dua total berbeda berarti belum pasti, jadi tidak diisi. */
export function findPurchaseTotal(text: string): PurchaseTotal | null {
  const found: PurchaseTotal[] = [];
  for (const match of text.matchAll(TOTAL)) {
    const amount = readAmount(match[1]!);
    if (amount === null || /\bongkir(?:nya)?\s*$/i.test(text.slice(0, match.index))) continue;
    found.push({ amount, start: match.index, end: match.index + match[0].replace(/[\s,-]+$/, '').length });
  }
  if (!found.length || new Set(found.map((item) => item.amount)).size > 1) return null;
  return found[0]!;
}
