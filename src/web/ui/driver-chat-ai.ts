import type { ChatCheckItem, ParsedChat } from './order-manual-draft.js';

const plain = (value: string): string => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Isian Order Baru yang boleh ditambahkan dari jawaban server (pembaca yang sama, dilengkapi AI). Yang sudah terbaca di HP tidak pernah diganti; kunci
 * hasilnya sama dengan `readOrderChat` supaya ditulis lewat jalur yang sama.
 */
export function aiFields(local: Readonly<Record<string, string>>, data: ParsedChat, service: string): Record<string, string> {
  const ride = service === 'ED_BIKE' || service === 'ED_CAR'; const send = service === 'ED_SEND';
  const found: [string, string | number | null][] = [
    ['customer_name', data.customer_name], ['customer_whatsapp', data.customer_whatsapp],
    ['recipient_name', send ? data.recipient_name : null], ['recipient_whatsapp', send ? data.recipient_whatsapp : null], ['delivery_fee_payer', send ? data.delivery_fee_payer : null],
    ['pickup_outlet_name', data.pickup.outlet_name], ['pickup_address', data.pickup.address], ['origin_region', data.pickup.region_name],
    ['destination_address', data.destination.address], ['destination_region', data.destination.region_name],
    ['payment_method', data.payment_method], ['purchase_amount', data.purchase_amount], ['item_description', ride ? null : data.item_description],
  ];
  const added: Record<string, string> = {};
  for (const [key, value] of found) if (value !== null && value !== '' && !local[key]) added[key] = String(value);
  const known = (local.notes ?? '').split('\n').map(plain);
  const extra = (data.notes ?? '').split('\n').filter((line) => line.trim() && !known.some((old) => old.includes(plain(line))));
  if (extra.length) added.notes = [local.notes, ...extra].filter(Boolean).join('\n');
  return added;
}

/** Catatan "perlu dicek" dari HP ditambah yang baru dari server, tanpa baris yang sama dua kali. */
export function aiChecks(local: readonly ChatCheckItem[], data: ParsedChat): ChatCheckItem[] {
  const all = [...local, ...data.checks, ...data.warnings.map((reason): ChatCheckItem => ({ field: null, label: 'Isian', reason }))];
  return all.filter((check, at) => all.findIndex((other) => other.field === check.field && other.reason === check.reason) === at);
}
