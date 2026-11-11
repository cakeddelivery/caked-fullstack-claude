import { eq } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { customers, orders } from '../../db/schema.js';
import { hasActivePush } from '../push/service.js';
import { enqueueMessage } from './outbox.js';
import { portalUrlFor } from './triggers.js';

type Store = Database | Transaction;

/**
 * Push to the customer about their own order: driver messages and order progress. Push only (never WhatsApp): the customer
 * receives it only because they tapped "Aktifkan Notifikasi" on their invoice or in the marketplace, so the opt-in is the
 * customer's own. The Owner's "Notifikasi Ke Pelanggan" switch keeps governing the automatic WhatsApp/push invoice message only.
 */
let context: { tokenSecret: string; baseUrl: string } | null = null;
export function configureCustomerPush(next: { tokenSecret: string; baseUrl: string }): void { context = next; }

const PROGRESS_PUSH: Record<string, { title: string; body: (code: string) => string }> = {
  PICKED_UP: { title: 'Pesanan Sudah Diambil', body: (code) => 'Driver sudah mengambil pesanan ' + code + '.' },
  GOING_TO_CUSTOMER: { title: 'Driver Menuju Lokasi Anda', body: (code) => 'Pesanan ' + code + ' sedang diantar ke lokasi Anda.' },
  ARRIVED_CUSTOMER: { title: 'Driver Sudah Tiba', body: (code) => 'Driver sudah tiba di lokasi Anda untuk pesanan ' + code + '.' },
  COMPLETED: { title: 'Pesanan Selesai', body: (code) => 'Pesanan ' + code + ' sudah selesai. Terima kasih!' },
  CANCELLED: { title: 'Pesanan Dibatalkan', body: (code) => 'Pesanan ' + code + ' dibatalkan. Ketuk untuk melihat rincian.' },
};
export const customerPushStatuses = Object.keys(PROGRESS_PUSH);

/** The push recipients of an order's customer: this order's invoice page and the customer's signed-in devices (marketplace app). */
async function recipientsOf(store: Store, orderId: string): Promise<string[]> {
  const recipients: string[] = [];
  if (await hasActivePush(store, 'ORDER', orderId)) recipients.push('order:' + orderId);
  const [row] = await store.select({ userId: customers.userId }).from(orders).innerJoin(customers, eq(customers.id, orders.customerId)).where(eq(orders.id, orderId));
  if (row?.userId && await hasActivePush(store, 'USER', row.userId)) recipients.push('user:' + row.userId);
  return recipients;
}

async function send(store: Store, orderId: string, input: { kind: string; dedupeKey: string; title: string; body: string; tag: string; anchor?: string }): Promise<void> {
  if (!context) return;
  const recipients = await recipientsOf(store, orderId);
  if (!recipients.length) return;
  const link = await portalUrlFor(store, context, orderId, false);
  if (!link) return;
  const url = link + (input.anchor ?? '');
  for (const recipient of recipients) {
    await enqueueMessage(store, { kind: input.kind, recipient, channel: 'PUSH', dedupeKey: input.dedupeKey + ':' + recipient, entityType: 'order', entityId: orderId, ttlHours: 24,
      body: JSON.stringify({ title: input.title, body: input.body, url, tag: input.tag }) });
  }
}

/** Order moved to a status the customer cares about (see PROGRESS_PUSH). Safe to call for any status. */
export async function pushOrderProgress(store: Store, order: { id: string; orderCode: string }, status: string): Promise<void> {
  const text = PROGRESS_PUSH[status];
  if (!text) return;
  await send(store, order.id, { kind: 'ORDER_PROGRESS', dedupeKey: 'progress:' + order.id + ':' + status, title: text.title, body: text.body(order.orderCode), tag: 'order:' + order.id });
}

/** A message from the driver in the order's chat. The tap opens the invoice page straight on the chat. */
export async function pushDriverChat(store: Store, order: { id: string; orderCode: string }, messageId: string, text: string): Promise<void> {
  const snippet = text.length > 90 ? text.slice(0, 87) + '…' : text;
  await send(store, order.id, { kind: 'ORDER_CHAT', dedupeKey: 'chat:' + messageId, title: 'Pesan Dari Driver', body: snippet, tag: 'chat:' + order.id, anchor: '#chat' });
}
