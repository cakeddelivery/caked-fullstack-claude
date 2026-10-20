import { eq } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { renderMessage, type TemplateCode } from './templates.js';
import { appSettings, drivers, orderPortalLinks, users } from '../../db/schema.js';
import { hasActivePush } from '../push/service.js';
import { openValue, hashToken, sealValue } from '../../shared/security.js';
import { randomBytes } from 'node:crypto';
import { enqueueMessage } from './outbox.js';

type Store = Database | Transaction;

export const idr = (value: number): string => 'Rp ' + value.toLocaleString('id-ID');
export const PORTAL_TOKEN_PURPOSE = 'portal-token';

export async function businessName(store: Store): Promise<string> {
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
  const body = await renderMessage(store, 'INVOICE_READY', { nama: order.customerName, kode_order: order.orderCode, driver: driver ? ' oleh ' + driver.name : '', link: url, usaha: name });
  await notify(store, { type: 'ORDER', id: order.id, phone: order.customerWhatsapp }, {
    kind: 'INVOICE_READY', dedupeKey: 'invoice:' + order.id, whatsappBody: body,
    pushTitle: 'Pesanan Selesai', pushBody: 'Pesanan ' + order.orderCode + ' sudah selesai. Ketuk untuk lihat invoice dan klaim gratis ongkir.', pushUrl: url,
    entityType: 'order', entityId: order.id, ttlHours: 72,
  });
}

/** The push title and a short, fixed push body for each driver-notice template; the WhatsApp text is the editable template itself. */
const DRIVER_NOTICE_TITLE: Record<string, string> = { DEPOSIT_APPROVED: 'Top-up', DEPOSIT_REJECTED: 'Top-up', CLAIM_PAID: 'Klaim Transfer', CLAIM_REJECTED: 'Klaim Transfer', REFUND_APPROVED: 'Refund Saldo', REFUND_REJECTED: 'Refund Saldo', CHANGE_APPROVED: 'Perubahan Data', CHANGE_REJECTED: 'Perubahan Data' };
const DRIVER_NOTICE_PUSH_BODY: Record<string, string> = {
  DEPOSIT_APPROVED: 'Top-up Anda sudah diverifikasi.', DEPOSIT_REJECTED: 'Top-up Anda ditolak admin.',
  CLAIM_PAID: 'Klaim transfer Anda sudah dibayarkan.', CLAIM_REJECTED: 'Klaim transfer Anda ditolak admin.',
  REFUND_APPROVED: 'Refund saldo resign Anda sudah ditransfer.', REFUND_REJECTED: 'Refund saldo resign Anda ditolak admin.',
  CHANGE_APPROVED: 'Perubahan data Anda disetujui admin.', CHANGE_REJECTED: 'Perubahan data Anda ditolak admin.',
};

/** A notice to a driver about something an admin decided (top-up, klaim TF, perubahan data). The WhatsApp text comes
 * from the Owner-editable template named by `template`; `nama` and `usaha` are filled in here, the caller only supplies
 * the decision-specific values (nomor, nominal, saldo, catatan). */
export async function queueDriverNotice(store: Store, input: { driverId: string; template: TemplateCode; values?: Record<string, string>; dedupeKey: string; entityType?: string; entityId?: string }): Promise<void> {
  const [row] = await store.select({ id: users.id, phone: users.whatsappNumber, name: users.displayName }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, input.driverId));
  if (!row) return;
  const name = await businessName(store);
  const body = await renderMessage(store, input.template, { nama: row.name, usaha: name, ...input.values });
  await notify(store, { type: 'USER', id: row.id, phone: row.phone }, {
    kind: input.template, dedupeKey: input.dedupeKey, whatsappBody: body,
    pushTitle: DRIVER_NOTICE_TITLE[input.template] ?? name, pushBody: DRIVER_NOTICE_PUSH_BODY[input.template] ?? body,
    ...(input.entityType ? { entityType: input.entityType } : {}), ...(input.entityId ? { entityId: input.entityId } : {}), ttlHours: 24,
  });
}
