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

export type CleanedOutletName = { name: string; removed: string[]; anyBranch: boolean };

export function cleanOutletName(raw: string): CleanedOutletName {
  const removed: string[] = [];
  let value = raw.replace(/\s+/g, ' ').trim();
  value = value.replace(PHONE_RE, (match) => { removed.push(match.trim()); return ' '; });
  let anyBranch = false;
  const delivery = DELIVERY_TAIL_RE.exec(value);
  if (delivery) { removed.push(delivery[0].trim()); value = value.slice(0, delivery.index); }
  const any = ANY_BRANCH_RE.exec(value);
  if (any) { anyBranch = true; removed.push(any[0].trim()); value = value.slice(0, any.index); }
  value = value.replace(FILLER_START_RE, '');
  // A trailing person name or filler left behind by the phone number ("... Edy"): only filler words are cut, never an unknown word.
  for (let guard = 0; guard < 3; guard++) value = value.replace(FILLER_END_RE, '');
  value = value.replace(/[\s,;:·|\-–—]+$/g, '').replace(/^[\s,;:·|\-–—]+/g, '').replace(/\s+/g, ' ').trim();
  return { name: value, removed, anyBranch };
}

/** The format hint shown under the outlet name (Cak Ed, 30 Nov 2026): brand first, the branch after a dash. */
export const OUTLET_NAME_FORMAT_HINT = 'Format: Nama Brand - Desa/Cabang, Contoh: Geprekin - Sukomulyo. Jangan Tulis Nomor HP Atau Perintah Pelanggan.';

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
