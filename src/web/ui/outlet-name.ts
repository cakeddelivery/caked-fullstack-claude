/**
 * Outlet names pasted from a customer's chat (Cak Ed, 30 Nov 2026): "Geprekin Mana Aja Kirim Ke SMP Sabilillah Sukodadi Edy 08974500707" is a
 * customer's instruction, not an outlet. The name keeps only the place; a phone number and the instruction that follows it go to the order notes.
 * Shared by the rule parser (server), the order form (browser) and the outlet resolver (server), so all three read a name the same way.
 */
const PHONE_RE = /(?:\+?62|0)\s?8[\d\s-]{7,13}\d/g;
/** "kirim ke ...", "antar ke ...", "dikirim ke ..." onward is where the customer starts talking about the destination. */
const DELIVERY_TAIL_RE = /\s+(?:tolong\s+)?(?:di)?(?:kirim|antar|anter)(?:kan)?\s+(?:ke|ya|aja|saja)\b.*$/i;
/** Fillers that say "any branch": the customer left the choice to the driver. */
const ANY_BRANCH_RE = /\s+(?:(?:outlet|cabang|toko|resto)\s+)?(?:yang\s+)?(?:mana\s+(?:aja|saja)|(?:yg\s+)?(?:terdekat|paling\s+dekat|yang\s+dekat)|terserah|bebas)\b.*$/i;
const FILLER_END_RE = /\s+(?:ya+|aja|saja|dong|deh|kak|kakak|min|mas|mbak)\s*$/i;
const FILLER_START_RE = /^(?:tolong\s+)?(?:beli(?:kan)?|pesan(?:kan)?|order(?:kan)?|minta|mau)\s+(?:di|dari|ke)?\s*/i;

/**
 * Temuan audit 764 outlet (Cak Ed, 29 Des 2026): nama outlet masih membawa nomor urut daftar ("1. Chatime"), jumlah pesanan ("2 Box Lumpia",
 * "Bakso Cak Malik 6 Porsi"), tautan peta, simbol tempelan chat, atau pesan untuk driver ("Tolong Fotoin Menu").
 */
const INVISIBLE_RE = /[\u200B-\u200F\u2060\uFEFF`*]|✅|☑|✔|➡|▶|•/g;
const LINK_RE = /https?:\/\/\S+/gi;
const LIST_NUMBER_RE = /^\d{1,2}\s*[.)\]]\s*(?=\D)/;
const UNIT = '(?:box|porsi|bungkus|bks|pcs|buah|cup|gelas|botol|kotak|paket|pack|pax)';
const QTY_START_RE = new RegExp('^\\d{1,3}\\s*(?:x\\s*)?' + UNIT + '\\b\\s*', 'i');
const QTY_END_RE = new RegExp('\\s+\\d{1,3}\\s*(?:x\\s*)?' + UNIT + '\\s*$', 'i');
/** A note to the driver written after the name. */
const NOTE_TAIL_RE = /[\s,;(]+(?:tolong|tlg|minta|kalau|kalo|klo|gpp|atas\s+nama)\b.*$/i;
/** The whole text is the customer's wish, not a place. */
const NOT_OUTLET_RE = /^(?:bebas+|t?e?rsera+h?|tersera\b|rekomendasi|mana\s+(?:aja|saja)|yang\s+mana|apa\s+(?:aja|saja))\b/i;
/** A street address written in the name column. */
const ADDRESS_RE = /^(?:jl|jln|jalan)\b\.?|\b(?:kec\.|kecamatan\b|kabupaten\b)/i;

export type CleanedOutletName = { name: string; removed: string[]; anyBranch: boolean };

export function cleanOutletName(raw: string): CleanedOutletName {
  const removed: string[] = [];
  let value = raw.replace(INVISIBLE_RE, '').replace(/\s+/g, ' ').trim();
  value = value.replace(LINK_RE, (match) => { removed.push(match); return ' '; }).replace(LIST_NUMBER_RE, '');
  value = value.replace(PHONE_RE, (match) => { removed.push(match.trim()); return ' '; });
  let anyBranch = false;
  const delivery = DELIVERY_TAIL_RE.exec(value);
  if (delivery) { removed.push(delivery[0].trim()); value = value.slice(0, delivery.index); }
  const any = ANY_BRANCH_RE.exec(value);
  if (any) { anyBranch = true; removed.push(any[0].trim()); value = value.slice(0, any.index); }
  value = value.replace(/\s+/g, ' ').trim().replace(FILLER_START_RE, '');
  for (const pattern of [NOTE_TAIL_RE, QTY_START_RE, QTY_END_RE]) {
    const found = pattern.exec(value);
    if (found) { removed.push(found[0].trim()); value = value.replace(pattern, ''); }
  }
  if (NOT_OUTLET_RE.test(value.trim())) { removed.push(value.trim()); value = ''; anyBranch = true; }
  // A trailing person name or filler left behind by the phone number ("... Edy"): only filler words are cut, never an unknown word.
  for (let guard = 0; guard < 3; guard++) value = value.replace(FILLER_END_RE, '');
  value = value.replace(/[\s,;:·|.\-–—]+$/g, '').replace(/^[\s,;:·|\-–—]+/g, '').replace(/\s+/g, ' ').trim();
  return { name: value, removed, anyBranch };
}

/** The outlet column of a chat: a street address written there is read as the pickup address instead. */
export function readOutletColumn(raw: string): { name: string; address: string | null; removed: string[] } {
  const cleaned = cleanOutletName(raw);
  if (ADDRESS_RE.test(cleaned.name)) return { name: '', address: cleaned.name, removed: cleaned.removed };
  return { name: cleaned.name, address: null, removed: cleaned.removed };
}

/** Why this text cannot become a new outlet, or null when it can. */
export function outletNameProblem(raw: string): string | null {
  const cleaned = cleanOutletName(raw);
  if (ADDRESS_RE.test(cleaned.name)) return 'Ini alamat, bukan nama outlet. Tulis nama tempatnya, alamat diisi di kolom Alamat.';
  if (cleaned.name.length < 3) return 'Nama outlet belum jelas. Tulis nama outlet yang dimaksud, format: Nama Brand - Desa/Cabang. Jangan tulis nomor HP, jumlah pesanan, atau "terserah".';
  return null;
}

/** Spellings drivers mix for one place (from the audit), so "Roket Chiken Lamongan" reads as "Rocket Chicken". */
const SPELLING: Record<string, string> = { roket: 'rocket', chiken: 'chicken', ciken: 'chicken', juice: 'jus', warun: 'warung', mbk: 'mbak', mb: 'mbak', lyly: 'lily' };
export const outletKey = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter((word) => word !== 'lamongan').map((word) => SPELLING[word] ?? word).join(' ');

/** Shows the problem under the field as soon as the driver leaves it, instead of only when the order is saved. */
export function guardOutletName(field: { input: { addEventListener(type: 'change', listener: () => void): void }; value(): string; setError(message: string | null): void }): void {
  field.input.addEventListener('change', () => { const typed = field.value().trim(); field.setError(typed ? outletNameProblem(typed) : null); });
}

/** The format hint shown under the outlet name (Cak Ed, 30 Nov 2026): brand first, the branch after a dash. */
export const OUTLET_NAME_FORMAT_HINT = 'Tulis Nama Tempat Saja (Brand - Desa/Cabang). Tanpa Nomor Urut, Jumlah Pesanan, Nomor HP, Alamat, Atau "Terserah". Tanpa Nama: Produk + Lokasi, Contoh: Nasi Goreng Depan SD Babat.';

/** True when the name still carries a phone number or a customer instruction, so it must not become an outlet. */
export function outletNameLooksPasted(name: string): boolean {
  const cleaned = cleanOutletName(name);
  return cleaned.removed.length > 0 && cleaned.name !== name.replace(/\s+/g, ' ').trim();
}

/** "Geprekin" + region "Sukomulyo, Lamongan, Lamongan" -> "Geprekin - Sukomulyo": the branch mark that tells two outlets of one brand apart. */
export function branchName(name: string, region: string | null | undefined, address?: string | null): string {
  const place = (region ?? '').split(',')[0]!.trim() || (address && address !== '-' ? address.split(',')[0]!.trim() : '');
  const base = name.split(/\s+-\s+/)[0]!.trim();
  return place ? base + ' - ' + place : base;
}

/** Brand part of a name written as "Brand - Cabang". */
export const outletBrand = (name: string): string => name.split(/\s+-\s+/)[0]!.trim();
export const hasBranchMark = (name: string): boolean => /\S\s+-\s+\S/.test(name);
