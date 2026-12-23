import { readChat } from '../../shared/order-chat/read.js';
import { CHAT_SERVICES, guessService, type ServiceGuess } from '../../shared/order-chat/service.js';
export { detectFormFamilies, type FormFamily } from '../../shared/order-chat/service.js';

/** Shared service-first contract, using the real driver form's existing control names. */
export const ORDER_SERVICES = CHAT_SERVICES;
const COMMON = ['service_code', 'customer_name', 'customer_whatsapp', 'pickup_address', 'destination_address', 'destination_region', 'origin_region', 'notes', 'payment_method', 'tariff_type', 'route', 'parking_amount'];
export function serviceDraftFields(code: string | null): string[] {
  if (code === 'ED_FOOD') return [...COMMON, 'pickup_outlet_name', 'item_description', 'order_count', 'order_unit', 'purchase_amount', 'items'];
  if (code === 'ED_SHOP') return [...COMMON, 'pickup_outlet_name', 'item_description', 'order_count', 'order_unit', 'purchase_amount', 'items'];
  if (code === 'ED_SEND') return [...COMMON, 'recipient_name', 'recipient_whatsapp', 'delivery_fee_payer', 'item_description', 'order_count', 'order_unit'];
  if (code === 'ED_BIKE' || code === 'ED_CAR') return [...COMMON, 'order_count', 'order_unit'];
  if (code === 'ED_RANDOM') return [...COMMON, 'item_description'];
  return COMMON;
} 

/** Scope provider output before it reaches the active form. Null/undefined fields remain absent. */
const RAW_COMMON = ['service_code', 'customer_name', 'customer_whatsapp', 'recipient_name', 'recipient_whatsapp', 'pickup_address', 'destination_address', 'destination_region', 'payment_method', 'notes', 'confidence'];
function rawServiceFields(code: string | null): string[] {
  if (code === 'ED_FOOD' || code === 'ED_SHOP') return [...RAW_COMMON, 'pickup_outlet_id', 'pickup_outlet_name', 'items', 'item_description'];
  if (code === 'ED_SEND' || code === 'ED_RANDOM') return [...RAW_COMMON, 'item_description'];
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

export function filterServiceDraft<T extends object>(draft: T, code: string | null): T {
  const allowed = new Set(serviceDraftFields(code));
  return Object.fromEntries(Object.entries(draft).filter(([field]) => allowed.has(field))) as T;
}
/** Ed Food vs Ed Shop share one template; the place named in the chat settles it only when it is a known outlet with a set family. */
export function marketplaceServiceFromOutlets(text: string, outlets: readonly { name: string; service_family?: string | null }[]): string | null {
  const { outlet, address } = readChat(text).pickup;
  const place = [outlet, address].filter(Boolean).join(' ').toLowerCase();
  if (!place) return null;
  const families = new Set(outlets.filter(outlet => outlet.name.length >= 3 && outlet.service_family && place.includes(outlet.name.toLowerCase())).map(outlet => outlet.service_family));
  if (families.size !== 1) return null;
  const [family] = [...families];
  return family === 'FOOD' ? 'ED_FOOD' : family === 'SHOP' ? 'ED_SHOP' : null;
}
/** Jenis layanan sebuah chat; aturannya ada di pembaca chat supaya Order Manual, Order Baru, dan pemeriksa AI selalu sepakat. */
export function detectOrderService(text: string, available: readonly string[] = ORDER_SERVICES): ServiceGuess {
  return guessService(text, available);
}
