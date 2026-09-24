import { eq } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings, drivers, orderPortalLinks, users } from '../../db/schema.js';
import { hasActivePush } from '../push/service.js';
import { openValue, hashToken, sealValue } from '../../shared/security.js';
import { randomBytes } from 'node:crypto';
import { enqueueMessage } from './outbox.js';

type Store = Database | Transaction;

const idr = (value: number): string => 'Rp ' + value.toLocaleString('id-ID');
export const PORTAL_TOKEN_PURPOSE = 'portal-token';

async function businessName(store: Store): Promise<string> {
  const [row] = await store.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, 'branding'));
  const name = (row?.value as { business_name?: string } | undefined)?.business_name;
  return name && name.trim() ? name.trim() : 'Cak Ed';
}

export type NotifyTarget = { type: 'USER' | 'ORDER'; id: string; phone: string };
export type NotifyInput = {
  kind: string; dedupeKey: string; whatsappBody: string; pushTitle: string; pushBody: string; pushUrl?: string | null;
  entityType?: string; entityId?: string; ttlHours?: number;
};

/**
 * Every automated notification in the app goes through here (per Owner decision: push notification is the default channel,
 * WhatsApp is only the fallback for a recipient with no active push subscription — e.g. an iPhone visitor who has not
 * "Added to Home Screen" yet). The choice is a fast indexed SELECT, not a network call, so it is safe inside the caller's
 * transaction; the actual send (WhatsApp text or Web Push) still only happens later, from the outbox worker.
 */
export async function notify(store: Store, target: NotifyTarget, input: NotifyInput): Promise<void> {
  const push = await hasActivePush(store, target.type, target.id);
  const base = {
    kind: input.kind, dedupeKey: input.dedupeKey,
    ...(input.entityType ? { entityType: input.entityType } : {}), ...(input.entityId ? { entityId: input.entityId } : {}), ...(input.ttlHours ? { ttlHours: input.ttlHours } : {}),
  };
  if (push) {
    await enqueueMessage(store, { ...base, channel: 'PUSH', recipient: target.type.toLowerCase() + ':' + target.id, body: JSON.stringify({ title: input.pushTitle, body: input.pushBody, url: input.pushUrl ?? null }) });
  } else {
    await enqueueMessage(store, { ...base, channel: 'WHATSAPP', recipient: target.phone, body: input.whatsappBody });
  }
}

/**
 * Customer invoice message, queued when an order completes. It re-sends the SAME portal link the driver already shared
 * (recovered from the sealed token), so nothing the customer holds stops working.
 */
export async function queueInvoiceReady(store: Store, context: { tokenSecret: string; baseUrl: string }, order: { id: string; orderCode: string; customerName: string; customerWhatsapp: string; driverId: string | null }): Promise<void> {
  const [link] = await store.select().from(orderPortalLinks).where(eq(orderPortalLinks.orderId, order.id));
  if (!link || link.revokedAt || link.expiresAt <= new Date()) return;
  let token = link.tokenSealed ? openValue(link.tokenSealed, context.tokenSecret, PORTAL_TOKEN_PURPOSE) : null;
  if (!token) {
    // Links issued before sealing existed cannot be recovered; replace them so the customer still gets a working invoice.
    token = randomBytes(32).toString('base64url');
    await store.update(orderPortalLinks).set({ tokenHash: hashToken(token, context.tokenSecret), tokenSealed: sealValue(token, context.tokenSecret, PORTAL_TOKEN_PURPOSE) }).where(eq(orderPortalLinks.id, link.id));
  }
  const [driver] = order.driverId ? await store.select({ name: users.displayName }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, order.driverId)) : [];
  const name = await businessName(store);
  const url = context.baseUrl.replace(/\/+$/, '') + '/portal/' + token;
  const body = [
    'Halo ' + order.customerName + ', pesanan ' + order.orderCode + ' sudah selesai diantar' + (driver ? ' oleh ' + driver.name : '') + '.',
    'Lihat invoice dan klaim gratis ongkir Anda di:',
    url,
    'Terima kasih telah memakai ' + name + '.',
  ].join('\n');
  await notify(store, { type: 'ORDER', id: order.id, phone: order.customerWhatsapp }, {
    kind: 'INVOICE_READY', dedupeKey: 'invoice:' + order.id, whatsappBody: body,
    pushTitle: 'Pesanan Selesai', pushBody: 'Pesanan ' + order.orderCode + ' sudah selesai. Ketuk untuk lihat invoice dan klaim gratis ongkir.', pushUrl: url,
    entityType: 'order', entityId: order.id, ttlHours: 72,
  });
}

const DRIVER_NOTICE_TITLE: Record<string, string> = { DEPOSIT_REVIEWED: 'Top-up', CLAIM_REVIEWED: 'Klaim Transfer', CHANGE_REVIEWED: 'Perubahan Data' };

/** A short notice to a driver about something an admin decided. */
export async function queueDriverNotice(store: Store, input: { driverId: string; kind: string; dedupeKey: string; text: string; entityType?: string; entityId?: string }): Promise<void> {
  const [row] = await store.select({ id: users.id, phone: users.whatsappNumber, name: users.displayName }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, input.driverId));
  if (!row) return;
  const name = await businessName(store);
  await notify(store, { type: 'USER', id: row.id, phone: row.phone }, {
    kind: input.kind, dedupeKey: input.dedupeKey, whatsappBody: 'Halo ' + row.name + ', ' + input.text + '\n— ' + name,
    pushTitle: DRIVER_NOTICE_TITLE[input.kind] ?? name, pushBody: input.text,
    ...(input.entityType ? { entityType: input.entityType } : {}), ...(input.entityId ? { entityId: input.entityId } : {}), ttlHours: 24,
  });
}

export const messages = {
  depositApproved: (number: string, amount: number, balance: number) => 'top-up ' + number + ' sebesar ' + idr(amount) + ' sudah diverifikasi. Saldo Anda sekarang ' + idr(balance) + '.',
  depositRejected: (number: string, note: string | null) => 'top-up ' + number + ' ditolak' + (note ? ' (' + note + ')' : '') + '. Ajukan ulang dengan bukti transfer yang jelas.',
  claimPaid: (number: string, amount: number) => 'klaim transfer ' + number + ' sebesar ' + idr(amount) + ' sudah dibayarkan ke rekening Anda. Cek bukti pembayaran di aplikasi.',
  claimRejected: (number: string, note: string | null) => 'klaim transfer ' + number + ' ditolak' + (note ? ' (' + note + ')' : '') + '. Ordernya kembali bisa diklaim setelah diperbaiki.',
  changeApproved: () => 'perubahan data Anda sudah disetujui admin dan berlaku sekarang.',
  changeRejected: (note: string | null) => 'perubahan data Anda ditolak admin' + (note ? ' (' + note + ')' : '') + '. Ajukan ulang bila perlu.',
};
