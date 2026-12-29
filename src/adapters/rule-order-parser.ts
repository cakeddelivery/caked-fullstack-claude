import { normalizeWhatsapp } from '../shared/security.js';
import { readChat, type ChatReading } from '../shared/order-chat/read.js';
import { regionIndex } from '../shared/order-chat/regions.js';
import { readOutletColumn } from '../web/ui/outlet-name.js';
import { isMarketplaceService } from '../web/ui/order-service-schema.js';
import { rawParseSchema, type OrderParser, type ParserContext, type RawParse } from './order-parser.js';

const normalizeText = (value: string) => value.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
const clip = (value: string | null | undefined, max: number): string | null => (value ? value.slice(0, max).trim() || null : null);

/** Catalogue products named in the order lines, with the quantity written on the same line. */
function findItems(lines: readonly string[], products: ParserContext['products']): { product_id: string; quantity: number }[] {
  const items: { product_id: string; quantity: number }[] = [];
  for (const line of lines) {
    const text = ' ' + normalizeText(line) + ' ';
    const product = products.filter((row) => normalizeText(row.name).length >= 3 && text.includes(' ' + normalizeText(row.name) + ' ')).sort((a, b) => b.name.length - a.name.length)[0];
    if (!product || items.some((item) => item.product_id === product.id)) continue;
    const quantity = Number(/\b(\d{1,3})\b/.exec(text.replace(normalizeText(product.name), ' '))?.[1] ?? 1);
    items.push({ product_id: product.id, quantity: Math.max(1, Math.min(999, quantity)) });
  }
  return items.slice(0, 50);
}

/** Seberapa lengkap dan pasti hasil bacanya: 1 bila semua isian pokok layanan itu terbaca tanpa keraguan. */
function confidenceOf(chat: ChatReading): number {
  const doubtful = new Set(chat.checks.map((check) => check.field));
  const part = (filled: unknown, ...fields: ChatReading['checks'][number]['field'][]): number => (!filled ? 0 : fields.some((field) => doubtful.has(field)) ? 0.5 : 1);
  const code = chat.service.code;
  const parts = [part(code, 'service'), part(chat.destination.address, 'destination'), part(chat.destination.region.name, 'destination_region'), part(chat.customer.phone, 'customer_phone'), part(chat.customer.name, 'customer_name')];
  if (code !== 'ED_RANDOM') parts.push(part(chat.pickup.outlet ?? chat.pickup.address, 'outlet', 'pickup'));
  if (code !== 'ED_BIKE' && code !== 'ED_CAR') parts.push(part(chat.items.length, 'items'));
  return Math.round((parts.reduce((sum, value) => sum + value, 0) / parts.length) * 100) / 100;
}

/** Hasil pembaca chat dalam bentuk yang sama dengan jawaban AI, supaya pemeriksaan terhadap master data berlaku sama untuk keduanya. */
export function rawFromReading(chat: ChatReading, context: ParserContext): RawParse {
  const code = chat.service.code;
  const market = isMarketplaceService(code) || (!code && chat.pickup.outlet !== null);
  const ride = code === 'ED_BIKE' || code === 'ED_CAR';
  const outlet = chat.pickup.outlet ? readOutletColumn(chat.pickup.outlet) : null;
  const phone = (value: string | null): string | null => (value ? normalizeWhatsapp(value) : null);
  const items = market ? findItems(chat.items, context.products) : [];
  // Barang yang dibawa penumpang bukan "Detail Barang": Ed Bike dan Ed Car tidak punya kolomnya, jadi masuk catatan.
  // Order Manual juga tidak punya kolom Jumlah dan Parkir; yang belum tersebut di pesanannya ikut ke catatan supaya tidak hilang.
  const { count, unit, parking } = chat.stated;
  const counted = ride || count === null || count === 1 || new RegExp('(?:^|\\D)' + count + '(?:\\D|$)').test(chat.items.join(' '));
  const extra = [...(counted ? [] : ['Jumlah: ' + count + (unit ? ' ' + unit : '')]), ...(parking ? ['Parkir: Rp' + String(parking).replace(/\B(?=(\d{3})+$)/g, '.')] : [])];
  const notes = [...(outlet?.removed ?? []), ...(ride ? chat.items : []), ...extra, ...chat.notes].join('\n');
  return rawParseSchema.parse({
    service_code: code,
    customer_name: clip(chat.customer.name, 120), customer_whatsapp: phone(chat.customer.phone),
    recipient_name: clip(chat.recipient.name, 120), recipient_whatsapp: phone(chat.recipient.phone),
    pickup_outlet_name: clip(outlet?.name, 160), pickup_address: clip(chat.pickup.address ?? outlet?.address, 500), pickup_region: chat.pickup.region.name,
    destination_address: clip(chat.destination.address, 500), destination_region: chat.destination.region.name,
    ...(items.length ? { items } : {}),
    item_description: ride ? null : clip(chat.items.join('\n'), 1000),
    payment_method: chat.payment, delivery_fee_payer: chat.payer, passenger_count: ride ? chat.passengers ?? chat.stated.count : null,
    scheduled_at: chat.schedule?.at ?? null, schedule_text: clip(chat.schedule?.text, 200), purchase_amount: chat.purchase, map_link: clip(chat.link, 500),
    notes: clip(notes, 1000),
    confidence: confidenceOf(chat),
  });
}

/**
 * Pembaca chat lokal: tanpa AI, tanpa jaringan, selalu tersedia. Aturannya ada di `shared/order-chat` dan dipakai juga oleh form Order Baru driver.
 * Isian yang tidak terbaca dibiarkan null, sama seperti jawaban AI, lalu diperiksa ulang di orders/parser.ts.
 */
export function createRuleParser(): OrderParser {
  return {
    enabled: true, model: 'rule-based',
    async parse(text, context): Promise<RawParse> {
      return rawFromReading(readChat(text, { regions: regionIndex(context.regions), ...(context.services.length ? { available: context.services.map((service) => service.code) } : {}) }), context);
    },
  };
}
