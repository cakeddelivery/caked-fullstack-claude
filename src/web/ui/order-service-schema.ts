/** Shared service-first contract, using the real driver form's existing control names. */
export const ORDER_SERVICES = ['ED_FOOD', 'ED_BIKE', 'ED_SEND', 'ED_SHOP', 'ED_CAR'] as const;
export type OrderService = typeof ORDER_SERVICES[number];
const COMMON = ['service_code', 'customer_name', 'customer_whatsapp', 'pickup_address', 'destination_address', 'destination_region', 'origin_region', 'notes', 'payment_method', 'tariff_type', 'route', 'parking_amount'];
export function serviceDraftFields(code: string | null): string[] {
  if (code === 'ED_FOOD') return [...COMMON, 'pickup_outlet_name', 'item_description', 'order_count', 'order_unit', 'purchase_amount', 'items'];
  if (code === 'ED_SHOP') return [...COMMON, 'pickup_outlet_name', 'item_description', 'order_count', 'order_unit', 'purchase_amount', 'items'];
  if (code === 'ED_SEND') return [...COMMON, 'recipient_name', 'recipient_whatsapp', 'delivery_fee_payer', 'item_description', 'order_count', 'order_unit'];
  if (code === 'ED_BIKE' || code === 'ED_CAR') return [...COMMON, 'order_count', 'order_unit'];
  return COMMON;
} 

/** Scope provider output before it reaches the active form. Null/undefined fields remain absent. */
const RAW_COMMON = ['service_code', 'customer_name', 'customer_whatsapp', 'recipient_name', 'recipient_whatsapp', 'pickup_address', 'destination_address', 'destination_region', 'payment_method', 'notes', 'confidence'];
function rawServiceFields(code: string | null): string[] {
  if (code === 'ED_FOOD' || code === 'ED_SHOP') return [...RAW_COMMON, 'pickup_outlet_id', 'pickup_outlet_name', 'items', 'item_description'];
  if (code === 'ED_SEND') return [...RAW_COMMON, 'item_description'];
  return RAW_COMMON;
}
export function scopeRawParse<T extends object>(raw: T, code: string | null): T {
  const allowed = new Set(rawServiceFields(code));
  const result = { ...raw } as Record<string, unknown>;
  for (const field of ['service_code', 'recipient_name', 'recipient_whatsapp', 'pickup_outlet_id', 'pickup_outlet_name', 'pickup_address', 'destination_address', 'destination_region', 'items', 'item_description', 'payment_method', 'notes']) {
    if (!allowed.has(field) && field in result) delete result[field];
  }
  if (code) result.service_code = code;
  return result as T;
} 

/** Provider item arrays are marketplace-only: transport forms use their package/passenger controls. */
export function isMarketplaceService(code: string | null): boolean { return code === 'ED_FOOD' || code === 'ED_SHOP'; } 

/** Provider output cannot turn an uncertain classification into Food. */
export function classifyService(text: string, available: readonly string[] = ORDER_SERVICES): string | null {
  const result = detectOrderService(text, available);
  return result.conflict ? null : result.code;
}
export function filterServiceDraft<T extends object>(draft: T, code: string | null): T {
  const allowed = new Set(serviceDraftFields(code));
  return Object.fromEntries(Object.entries(draft).filter(([field]) => allowed.has(field))) as T;
}
/** Explicit declarations > vehicle specificity > purchase intent > pickup+dropoff > taxonomy.
 * Conflicting declarations need driver confirmation; a transport/package mentioning food is not Food. */
export type FormFamily = 'SEND' | 'RIDE' | 'MARKETPLACE';
/** Labels that belong to exactly one order form template (Cak Ed, 24 Nov 2026). Matched on the field name before the colon, never on free text. */
const FAMILY_LABELS: Record<FormFamily, readonly string[]> = {
  SEND: ['nama pengirim', 'nama penerima', 'barang yg dikirim', 'barang yang dikirim', 'pembayaran ongkir', 'wa pengirim', 'wa penerima'],
  RIDE: ['nama penumpang', 'jam jemput', 'jumlah penumpang'],
  MARKETPLACE: ['alamat dan nama tempat pembelian', 'alamat tempat pembelian', 'nama tempat pembelian', 'detail pesanan', 'detail pesanan nama pesanan+jumlah'],
};
const fieldLabel = (raw: string): string => raw.toLowerCase().replace(/\([^)]*\)/g, '').replace(/[.*•]/g, '').replace(/\s+/g, ' ').trim();
/** Which form template(s) the labeled lines of a pasted chat belong to. One entry = unambiguous; several = conflict. */
export function detectFormFamilies(text: string): FormFamily[] {
  const found = new Set<FormFamily>();
  for (const line of text.slice(0, 4000).split(/\r?\n/)) {
    const match = /^[\s•*\-]*([^:\n]{1,80}?)\s*:/.exec(line);
    if (!match) continue;
    const label = fieldLabel(match[1]!);
    const full = fieldLabel(line.slice(0, line.indexOf(':')));
    for (const family of Object.keys(FAMILY_LABELS) as FormFamily[]) {
      if (FAMILY_LABELS[family].includes(label) || FAMILY_LABELS[family].includes(full)) found.add(family);
    }
  }
  return [...found];
}
/** Ed Food vs Ed Shop share one template; the place named in the chat settles it only when it is a known outlet with a set family. */
export function marketplaceServiceFromOutlets(text: string, outlets: readonly { name: string; service_family?: string | null }[]): string | null {
  const place = text.split(/\r?\n/).map(line => /^[\s•*\-]*alamat\s+dan\s+nama\s+tempat\s+pembelian[^:]*:\s*(.+)$/i.exec(line)?.[1] ?? /^[\s•*\-]*nama\s+tempat\s+pembelian[^:]*:\s*(.+)$/i.exec(line)?.[1]).find(Boolean)?.toLowerCase();
  if (!place) return null;
  const families = new Set(outlets.filter(outlet => outlet.name.length >= 3 && outlet.service_family && place.includes(outlet.name.toLowerCase())).map(outlet => outlet.service_family));
  if (families.size !== 1) return null;
  const [family] = [...families];
  return family === 'FOOD' ? 'ED_FOOD' : family === 'SHOP' ? 'ED_SHOP' : null;
}
export function detectOrderService(text: string, available: readonly string[] = ORDER_SERVICES): { code: string | null; conflict: boolean; family?: FormFamily | null } {
  const value = text.slice(0, 4000).toLowerCase().replace(/[_*-]/g, ' ').replace(/\s+/g, ' ');
  const declarations = [...value.matchAll(/\bed\s+(food|bike|send|shop|car)\b/g)].map(match => 'ED_' + match[1]!.toUpperCase());
  const declared = [...new Set(declarations)];
  if (declared.length > 1) return { code: null, conflict: true };
  const supported = (code: string): { code: string | null; conflict: boolean } => ({ code: available.includes(code) ? code : null, conflict: false });
  if (declared[0]) return supported(declared[0]);
  // No title: read the form's own field names. Free text (notes, item names) can no longer move a form into another service.
  const families = detectFormFamilies(text);
  if (families.length > 1) return { code: null, conflict: true };
  if (families[0]) {
    const family = families[0];
    const withFamily = (code: string | null): { code: string | null; conflict: boolean; family: FormFamily } => ({ ...supported(code ?? ''), family });
    if (family === 'SEND') return withFamily('ED_SEND');
    if (family === 'RIDE') return withFamily(/\b(?:car|mobil)\b/.test(value) ? 'ED_CAR' : /\b(?:bike|ojek|motor)\b/.test(value) ? 'ED_BIKE' : null);
    const food = /\b(?:food|makanan|minuman|nasi|ayam|bakso|mie|mi|soto|sate|goreng|pizza|burger|kopi|teh|kue|roti|porsi|resto|restoran|warung)\b/.test(value);
    const shop = /\b(?:shop|belanja|sabun|sampo|shampo|detergen|sembako|obat|minimarket|indomaret|alfamart)\b/.test(value);
    return withFamily(food && !shop ? 'ED_FOOD' : shop && !food ? 'ED_SHOP' : null);
  }
  if (/\b(?:atau|mungkin|kira kira)\b|\?/.test(value)) return { code: null, conflict: false };
  if (/\b(?:car|mobil)\b/.test(value)) return supported('ED_CAR');
  if (/\b(?:bike|ojek|jemput)\b/.test(value)) return supported('ED_BIKE');
  if (/\bpenumpang\b/.test(value)) return supported('ED_CAR');
  if (/\b(?:pickup|pick up|ambil|take|jemput|dari)\b/.test(value) && /\b(?:antar|kirim|dropoff|drop off|tujuan|ke)\b/.test(value)) return supported('ED_SEND');
  const purchase = /\b(?:belanja|belikan|beli|order|pesan)\b/.test(value);
  const food = /\b(?:food|makanan|minuman|nasi|ayam|bakso|mie|mi|soto|sate|goreng|pizza|burger|kopi|teh|kue|roti|porsi|resto|restoran|warung)\b/.test(value);
  const shop = /\b(?:shop|belanja|sabun|sampo|shampo|detergen|sembako|obat|minimarket|indomaret|alfamart)\b/.test(value);
  if (purchase && shop && !food) return supported('ED_SHOP');
  if (purchase && food && !shop) return supported('ED_FOOD');
  if (purchase && food && shop) return { code: null, conflict: true };
  const pickup = /\b(?:pickup|pick up|ambil|take|dari)\b/.test(value);
  const delivery = /\b(?:antar(?:kan)?\s+ke|kirim\s+ke|delivery|dropoff|drop off|tujuan|ke\s+(?:jalan|jl|gang|gg|perum))\b/.test(value);
  if (pickup && delivery) return supported('ED_SEND');
  if (/\b(?:send|kurir|paket|dokumen)\b/.test(value) && delivery) return supported('ED_SEND');
  if (food && !shop) return supported('ED_FOOD');
  if (shop && !food && purchase) return supported('ED_SHOP');
  return { code: null, conflict: false };
}
