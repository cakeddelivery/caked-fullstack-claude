import { CHAT_FIELD_LABELS } from '../../shared/order-chat/field-labels.js';
import { quantityEnd } from '../../shared/order-chat/items.js';
import { readChat, type ChatReading, type ChatService } from '../../shared/order-chat/read.js';
import type { RegionIndex } from '../../shared/order-chat/regions.js';
import { tokenize } from '../../shared/order-chat/tokens.js';
import { NUMBER_WORDS } from '../../shared/order-chat/words.js';
import type { ChatCheckItem, RegionCandidate } from './order-manual-draft.js';
import { readOutletColumn } from './outlet-name.js';
import { filterServiceDraft, isMarketplaceService } from './order-service-schema.js';

const UNIT_NAMES: Readonly<Record<string, string>> = { porsi: 'Porsi', prsi: 'Porsi', prs: 'Porsi', pcs: 'Pcs', pc: 'Pcs', box: 'Box', paket: 'Paket', karton: 'Karton', dokumen: 'Dokumen' };
const WEIGHT = /^(?:kg|kilo|kilogram|ons|gram|gr|liter|ltr|lt|l|ml|meter|m|cm)$/;

/** Jumlah dan satuan satu baris pesanan: "nasi goreng 2 porsi", "Es teh = 3", "x2". Berat dan baris tanpa jumlah tidak dihitung. */
function quantityOf(line: string): { count: number; unit: string | null } | null {
  const tokens = tokenize(line);
  for (let i = 0; i < tokens.length; i++) {
    const end = quantityEnd(tokens, i);
    if (!end) continue;
    const text = tokens.slice(i, end).map((token) => token.word).join(' ');
    const match = /^x?\s*(\d{1,4}|[a-z]+?)\s*x?\s*([a-z]*)$/.exec(text);
    const count = match ? NUMBER_WORDS[match[1]!] ?? Number(match[1]) : NaN;
    return Number.isSafeInteger(count) && count > 0 && !WEIGHT.test(match![2]!) ? { count, unit: UNIT_NAMES[match![2]!] ?? null } : null;
  }
  return null;
}

/** Jumlah semua barang, hanya bila setiap baris menyebut jumlahnya sendiri. */
function totalOf(items: readonly string[]): { count: number; unit: string | null } | null {
  const each = items.map(quantityOf);
  if (!each.length || each.some((item) => item === null)) return null;
  const count = each.reduce((sum, item) => sum + item!.count, 0);
  return count <= 100 ? { count, unit: each.every((item) => item!.unit === each[0]!.unit) ? each[0]!.unit : null } : null;
}

export type OrderChatDraft = { fields: Record<string, string>; reading: ChatReading };

/**
 * Isi form Order Baru driver dari chat pelanggan, tanpa AI dan tanpa jaringan. Pembacaannya dikerjakan `readChat` (dipakai juga oleh Order Manual);
 * di sini hasilnya hanya dipetakan ke nama kolom form. Nama tempat, alamat, dan angka tidak pernah dikarang; yang ragu ada di `reading.checks`.
 */
export function readOrderChat(text: string, activeService?: string, options: { regions?: RegionIndex | null; available?: readonly string[]; now?: Date } = {}): OrderChatDraft {
  const reading = readChat(text, { ...options, ...(activeService ? { service: activeService as ChatService } : {}) });
  const code = reading.service.code;
  const market = isMarketplaceService(code) || (!code && reading.pickup.outlet !== null);
  const ride = code === 'ED_BIKE' || code === 'ED_CAR';
  const fields: Record<string, string> = {};
  const put = (key: string, value: string | number | null | undefined): void => { if (value !== null && value !== undefined && value !== '') fields[key] = String(value); };
  const notes: string[] = [];

  put('service_code', code);
  put('customer_name', reading.customer.name); put('customer_whatsapp', reading.customer.phone);
  put('recipient_name', reading.recipient.name); put('recipient_whatsapp', reading.recipient.phone);
  if (reading.pickup.outlet) {
    // Cak Ed, 30 Nov 2026: a pasted chat line is not an outlet name; the customer's instruction goes to the notes.
    const outlet = readOutletColumn(reading.pickup.outlet);
    put('pickup_outlet_name', outlet.name); notes.push(...outlet.removed);
  }
  put('pickup_address', reading.pickup.address ?? (reading.pickup.outlet ? readOutletColumn(reading.pickup.outlet).address : null)); put('origin_region', reading.pickup.region.name);
  put('destination_address', reading.destination.address); put('destination_region', reading.destination.region.name);
  put('payment_method', reading.payment);
  if (code === 'ED_SEND') put('delivery_fee_payer', reading.payer);
  put('purchase_amount', reading.purchase);
  put('parking_amount', reading.stated.parking); put('tariff_type', reading.stated.tariff); put('route', reading.stated.route);

  if (ride) {
    notes.push(...reading.items);
    put('order_count', reading.passengers ?? reading.stated.count); if (reading.passengers !== null) put('order_unit', 'Penumpang');
  } else {
    put('item_description', reading.items.join('\n'));
    // Banyak tempat: jumlah di kolom utama milik tempat pertama saja.
    const total = totalOf(reading.places ? reading.places[0]!.items : reading.items);
    put('order_count', reading.stated.count ?? total?.count); put('order_unit', reading.stated.unit ?? total?.unit);
  }
  // Order Baru tidak punya kolom jadwal, jadi jamnya ditulis di catatan.
  if (reading.schedule && (ride || !reading.schedule.now)) notes.push((ride ? 'Jam jemput: ' : market ? 'Jam antar: ' : 'Jadwal: ') + reading.schedule.text);
  notes.push(...reading.notes);
  put('notes', [...new Set(notes)].join('\n'));
  return { fields: code ? filterServiceDraft(fields, code) : fields, reading };
}

/**
 * Catatan hasil baca untuk driver: yang perlu dicocokkan, yang tidak ada di chat, dan desa lain yang mirip. Region hanya disebut kurang bila daftar
 * region sudah dimuat, karena sebelum itu memang belum bisa dicocokkan.
 */
export function orderChatSummary({ fields, reading }: OrderChatDraft, service: string, regionsReady: boolean): { checks: ChatCheckItem[]; missing: string[]; regions: RegionCandidate[] } {
  const send = service === 'ED_SEND'; const ride = service === 'ED_BIKE' || service === 'ED_CAR'; const market = isMarketplaceService(service);
  const required: [string, string | undefined][] = [
    ['WhatsApp Pelanggan', fields.customer_whatsapp], ['Nama Pelanggan', fields.customer_name],
    ...(market ? [['Nama Tempat', fields.pickup_outlet_name ?? fields.pickup_address]] as [string, string | undefined][] : send || ride ? [[send ? 'Alamat Pengambilan' : 'Alamat Jemput', fields.pickup_address]] as [string, string | undefined][] : []),
    ['Alamat Tujuan', fields.destination_address], ...(regionsReady ? [['Region Tujuan', fields.destination_region]] as [string, string | undefined][] : []),
    ...(ride ? [] : [[market ? 'Pesanan' : 'Detail Barang', fields.item_description]] as [string, string | undefined][]),
  ];
  return {
    checks: reading.checks.map((check) => ({ field: check.field, label: CHAT_FIELD_LABELS[check.field], reason: check.reason })),
    missing: required.filter(([, value]) => !value).map(([label]) => label),
    regions: reading.destination.region.candidates.filter((name) => name !== fields.destination_region).map((name) => ({ name, source: 'CHAT', orders: 0 })),
  };
}

/** Hanya isian formnya; dipakai saat catatan "perlu dicek" tidak diperlukan. */
export function localOrderDraft(text: string, activeService?: string): Record<string, string> {
  return readOrderChat(text, activeService).fields;
}

/** Form control names and draft keys must share one vocabulary, including intentional clears. */
export function canonicalDraftField(name: string): string {
  return ({ 'destination.address': 'destination_address', 'destination.region': 'destination_region', 'destination.region_name': 'destination_region', 'stop1.outlet': 'pickup_outlet_name', 'stop1.address': 'pickup_address', 'stop1.region': 'origin_region', 'stop1.purchase': 'purchase_amount', parking: 'parking_amount' } as Record<string, string>)[name] ?? name;
}

/** Edits are sticky for the lifetime of the form, including intentional clears. */
export class DraftGuard {
  private generation = 0;
  private stopped = false;
  private edited = new Set<string>();
  edit(field: string): void { this.edited.add(canonicalDraftField(field)); }
  begin(): number { return ++this.generation; }
  accept(generation: number, field: string): boolean { return !this.stopped && generation === this.generation && !this.edited.has(canonicalDraftField(field)); }
  /** Chat diubah: kolom yang pernah diketik kembali mengikuti chat, kecuali yang disebut. */
  release(keep: readonly string[] = []): void { for (const field of this.edited) if (!keep.includes(field)) this.edited.delete(field); }
  protected(field: string): boolean { return this.edited.has(canonicalDraftField(field)); }
  stop(): void { this.stopped = true; this.generation++; }
}
