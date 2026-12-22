import { and, eq, gt, isNull, lte, or } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { renderMessage, type TemplateCode } from './templates.js';
import { appSettings, drivers, orderPortalLinks, permissions, rolePermissions, roles, userRoles, users } from '../../db/schema.js';
import { hasActivePush } from '../push/service.js';
import { openValue, hashToken, sealValue } from '../../shared/security.js';
import { randomBytes } from 'node:crypto';
import { enqueueMessage } from './outbox.js';
import { extraRecipientsFor } from './extra-recipients.js';
import { customerNotificationsOn } from './customer-switch.js';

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
  kind: string; dedupeKey: string; whatsappBody: string; pushTitle: string; pushBody: string; pushUrl?: string | null; pushTag?: string;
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
    await enqueueMessage(store, { ...base, channel: 'PUSH', recipient: target.type.toLowerCase() + ':' + target.id, body: JSON.stringify({ title: input.pushTitle, body: input.pushBody, url: input.pushUrl ?? null, ...(input.pushTag ? { tag: input.pushTag } : {}) }) });
  } else {
    await enqueueMessage(store, { ...base, channel: 'WHATSAPP', recipient: target.phone, body: input.whatsappBody });
  }
}

/**
 * The invoice link of an order, recovered from its sealed token. Links issued before sealing existed cannot be recovered: with
 * `replaceUnrecoverable` they are replaced by a new one (right for a message that carries the new link to the customer), otherwise
 * the result is null and the link the customer already holds keeps working. Null as well when there is no usable link.
 */
export async function portalUrlFor(store: Store, context: { tokenSecret: string; baseUrl: string }, orderId: string, replaceUnrecoverable = true): Promise<string | null> {
  const [link] = await store.select().from(orderPortalLinks).where(eq(orderPortalLinks.orderId, orderId));
  if (!link || link.revokedAt || link.expiresAt <= new Date()) return null;
  let token = link.tokenSealed ? openValue(link.tokenSealed, context.tokenSecret, PORTAL_TOKEN_PURPOSE) : null;
  if (!token) {
    if (!replaceUnrecoverable) return null;
    // Links issued before sealing existed cannot be recovered; replace them so the customer still gets a working invoice.
    token = randomBytes(32).toString('base64url');
    await store.update(orderPortalLinks).set({ tokenHash: hashToken(token, context.tokenSecret), tokenSealed: sealValue(token, context.tokenSecret, PORTAL_TOKEN_PURPOSE) }).where(eq(orderPortalLinks.id, link.id));
  }
  return context.baseUrl.replace(/\/+$/, '') + '/portal/' + token;
}

/**
 * Customer message sent the moment a driver takes the order (driver self-input, or Admin assigning a driver): it says who is
 * handling the order and carries the invoice link. It re-sends the SAME portal link the driver already holds (recovered from
 * the sealed token), so nothing the customer holds stops working.
 */
export async function queueDriverAssigned(store: Store, context: { tokenSecret: string; baseUrl: string }, order: { id: string; orderCode: string; customerName: string; customerWhatsapp: string; driverId: string }): Promise<void> {
  if (!(await customerNotificationsOn(store))) return;
  const url = await portalUrlFor(store, context, order.id);
  if (!url) return;
  const [driver] = await store.select({ name: users.displayName }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, order.driverId));
  const name = await businessName(store);
  const body = await renderMessage(store, 'ORDER_ASSIGNED', { nama: order.customerName, kode_order: order.orderCode, driver: driver?.name ?? 'kami', link: url, usaha: name });
  await notify(store, { type: 'ORDER', id: order.id, phone: order.customerWhatsapp }, {
    kind: 'ORDER_ASSIGNED', dedupeKey: 'assigned:' + order.id + ':' + order.driverId, whatsappBody: body,
    pushTitle: 'Pesanan Diproses', pushBody: 'Pesanan ' + order.orderCode + ' sedang diproses oleh ' + (driver?.name ?? 'driver') + '. Ketuk untuk lihat invoice.', pushUrl: url,
    entityType: 'order', entityId: order.id, ttlHours: 72,
  });
}

/** Outlet Menyusul (Cak Ed, 29 Nov 2026): the outlet the driver found raised the ongkir, so the customer is told and can read the new invoice. */
export async function queueOutletPriceRise(store: Store, context: { tokenSecret: string; baseUrl: string }, order: { id: string; orderCode: string; customerName: string; customerWhatsapp: string }, change: { outlet: string; from: number; to: number; waiting: boolean }): Promise<void> {
  if (!(await customerNotificationsOn(store))) return;
  const url = await portalUrlFor(store, context, order.id);
  if (!url) return;
  const money = (value: number) => 'Rp' + value.toLocaleString('id-ID');
  const body = await renderMessage(store, 'ORDER_OUTLET_PRICE_RISE', { nama: order.customerName, kode_order: order.orderCode, outlet: change.outlet, dari: money(change.from), menjadi: money(change.to), keterangan: change.waiting ? 'Perubahan ini sedang diperiksa admin kami.' : '', link: url, usaha: await businessName(store) });
  await notify(store, { type: 'ORDER', id: order.id, phone: order.customerWhatsapp }, {
    kind: 'ORDER_OUTLET_PRICE_RISE', dedupeKey: 'outlet-price:' + order.id + ':' + change.to, whatsappBody: body,
    pushTitle: 'Ongkir Pesanan Berubah', pushBody: 'Pesanan ' + order.orderCode + ': outlet ' + change.outlet + ' ditetapkan, ongkir menjadi ' + money(change.to) + '.', pushUrl: url,
    entityType: 'order', entityId: order.id, ttlHours: 24,
  });
}

/** Ganti Outlet (Cak Ed, 1 Des 2026): after the driver's second outlet change the customer learns what a third change and a cancellation cost. */
export async function queueOutletSecondChange(store: Store, context: { tokenSecret: string; baseUrl: string }, order: { id: string; orderCode: string; customerName: string; customerWhatsapp: string }, info: { outlet: string; changeFee: number; cancelFee: number }): Promise<void> {
  if (!(await customerNotificationsOn(store))) return;
  const url = await portalUrlFor(store, context, order.id);
  if (!url) return;
  const money = (value: number) => 'Rp' + value.toLocaleString('id-ID');
  const body = await renderMessage(store, 'ORDER_OUTLET_SECOND_CHANGE', { nama: order.customerName, kode_order: order.orderCode, outlet: info.outlet, biaya_ganti: money(info.changeFee), biaya_batal: money(info.cancelFee), link: url, usaha: await businessName(store) });
  await notify(store, { type: 'ORDER', id: order.id, phone: order.customerWhatsapp }, {
    kind: 'ORDER_OUTLET_SECOND_CHANGE', dedupeKey: 'outlet-second:' + order.id, whatsappBody: body,
    pushTitle: 'Outlet Diganti Dua Kali', pushBody: 'Pesanan ' + order.orderCode + ': ganti outlet ketiga dan seterusnya ' + money(info.changeFee) + ' per tempat; batal ' + money(info.cancelFee) + '. Ketuk untuk lihat invoice.', pushUrl: url,
    entityType: 'order', entityId: order.id, ttlHours: 24,
  });
}

/** Admin-portal address for deep links in admin messages (same host the admin signs in on; falls back to the main origin). */
/** The address sent to admins for a top-up or claim: a page whose link preview shows the proof of transfer, then forwards to that submission (see app.ts, /keuangan/top-up/:id). */
export function proofLink(kind: 'top-up' | 'klaim', id: string): string { return adminBase() + '/keuangan/' + kind + '/' + id; }

function adminBase(): string {
  return (process.env.ADMIN_ORIGIN ?? process.env.ALLOWED_ORIGIN ?? '').replace(/\/+$/, '');
}

/** Link in the "new driver application" notice: one address per applicant. It opens a WhatsApp preview with the applicant's selfie and then that applicant's review popup, not the whole queue (Owner, 2 Nov 2026). */
export const applicationLink = (applicationId: string): string => adminBase() + '/driver/verifikasi/' + applicationId;

/** Personal page where an invited applicant confirms attendance (public customer host; the random token is the only credential). */
export const interviewConfirmLink = (token: string): string => (process.env.ALLOWED_ORIGIN ?? '').replace(/\/+$/, '') + '/interview/' + token;

/** Driver-portal address for deep links in driver messages. */
export function driverBase(): string {
  return (process.env.DRIVER_ORIGIN ?? process.env.ALLOWED_ORIGIN ?? '').replace(/\/+$/, '');
}

/** Active staff accounts whose role carries `permission`, one WhatsApp number each. */
export async function staffWith(store: Store, permission: string): Promise<{ id: string; phone: string }[]> {
  const now = new Date();
  const rows = await store.select({ id: users.id, phone: users.whatsappNumber }).from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId))
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id)).innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
    .where(and(eq(permissions.code, permission), eq(users.status, 'ACTIVE'), isNull(users.deletedAt), eq(userRoles.status, 'ACTIVE'), isNull(userRoles.deletedAt), isNull(userRoles.revokedAt),
      lte(userRoles.effectiveFrom, now), or(isNull(userRoles.effectiveUntil), gt(userRoles.effectiveUntil, now)), eq(roles.status, 'ACTIVE'), isNull(roles.deletedAt)));
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}

/**
 * WhatsApp AND push to every admin who may act on a new request (permission decides who), with a link into the admin portal
 * (Owner, 22 Okt 2026: both channels; push only for admins with an active subscription).
 */
export async function queueAdminNotice(store: Store, input: { permission: string; template: TemplateCode; path: string; pushTitle: string; pushBody: string; values: Record<string, string>; dedupeKey: string; entityType: string; entityId: string; link?: string }): Promise<void> {
  const recipients = await staffWith(store, input.permission);
  const link = input.link ?? adminBase() + '/#' + input.path;
  // Extra numbers the Owner added (e.g. Cak Ed's own) for this kind of notice; a number that already belongs to a staff account is not messaged twice. WhatsApp only.
  const staffPhones = new Set(recipients.map((person) => person.phone));
  const extras = (await extraRecipientsFor(store, input.template)).filter((extra) => !staffPhones.has(extra.phone));
  if (!recipients.length && !extras.length) return;
  const body = await renderMessage(store, input.template, { usaha: await businessName(store), link, ...input.values });
  const base = { kind: input.template, entityType: input.entityType, entityId: input.entityId, ttlHours: 24 };
  for (const person of recipients) {
    await enqueueMessage(store, { ...base, recipient: person.phone, body, dedupeKey: input.dedupeKey + ':' + person.id });
    if (await hasActivePush(store, 'USER', person.id)) {
      await enqueueMessage(store, { ...base, channel: 'PUSH', recipient: 'user:' + person.id, body: JSON.stringify({ title: input.pushTitle, body: input.pushBody, url: link }), dedupeKey: input.dedupeKey + ':push:' + person.id });
    }
  }
  for (const extra of extras) await enqueueMessage(store, { ...base, recipient: extra.phone, body, dedupeKey: input.dedupeKey + ':extra:' + extra.id });
}

/** The push title and a short, fixed push body for each driver-notice template; the WhatsApp text is the editable template itself. */
const DRIVER_NOTICE_TITLE: Record<string, string> = { DRIVER_SCHEDULED_PICKUP: 'Order Terjadwal', DRIVER_DOCUMENT_EXPIRING: 'SIM/STNK Perlu Diperbarui', DRIVER_APPROVED: 'Pendaftaran Disetujui', MONTHLY_REWARD_WON: 'Juara Bulan Ini', DEPOSIT_APPROVED: 'Top-up', DEPOSIT_REJECTED: 'Top-up', CLAIM_PAID: 'Klaim Transfer', CLAIM_REJECTED: 'Klaim Transfer', REFUND_APPROVED: 'Refund Saldo', REFUND_REJECTED: 'Refund Saldo' };
const DRIVER_NOTICE_PUSH_BODY: Record<string, string> = {
  DRIVER_SCHEDULED_PICKUP: 'Ada order terjadwal yang sebentar lagi harus dijemput.',
  DRIVER_DOCUMENT_EXPIRING: 'SIM atau STNK Anda hampir atau sudah kedaluwarsa. Mohon segera diperbarui.',
  DRIVER_APPROVED: 'Pendaftaran Anda disetujui. Login lalu segera ganti password.',
  MONTHLY_REWARD_WON: 'Selamat, Anda juara reward bulanan! Klaim hadiah Anda sekarang.',
  DEPOSIT_APPROVED: 'Top-up Anda sudah diverifikasi.', DEPOSIT_REJECTED: 'Top-up Anda ditolak admin.',
  CLAIM_PAID: 'Klaim transfer Anda sudah dibayarkan.', CLAIM_REJECTED: 'Klaim transfer Anda ditolak admin.',
  REFUND_APPROVED: 'Refund saldo resign Anda sudah ditransfer.', REFUND_REJECTED: 'Refund saldo resign Anda ditolak admin.',
};

/** A notice to a driver about something an admin decided (top-up, klaim TF, perubahan data). The WhatsApp text comes
 * from the Owner-editable template named by `template`; `nama` and `usaha` are filled in here, the caller only supplies
 * the decision-specific values (nomor, nominal, saldo, catatan). */
export async function queueDriverNotice(store: Store, input: { driverId: string; template: TemplateCode; values?: Record<string, string>; dedupeKey: string; entityType?: string; entityId?: string }): Promise<void> {
  const [row] = await store.select({ id: users.id, phone: users.whatsappNumber, name: users.displayName }).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(eq(drivers.id, input.driverId));
  if (!row) return;
  const name = await businessName(store);
  const link = input.values?.link ?? (input.template === 'DRIVER_APPROVED' ? driverBase() : driverBase() + '/#/saldo');
  const body = await renderMessage(store, input.template, { nama: row.name, usaha: name, link, ...input.values });
  await notify(store, { type: 'USER', id: row.id, phone: row.phone }, {
    kind: input.template, dedupeKey: input.dedupeKey, whatsappBody: body,
    pushTitle: DRIVER_NOTICE_TITLE[input.template] ?? name, pushBody: DRIVER_NOTICE_PUSH_BODY[input.template] ?? body, pushUrl: link,
    ...(input.entityType ? { entityType: input.entityType } : {}), ...(input.entityId ? { entityId: input.entityId } : {}), ttlHours: 24,
  });
}

/** Tells a newly approved staff member how to sign in: link, email, and the one-time starting password (the first login forces a new one). Sent to the number given at registration. */
export async function queueStaffApprovedNotice(store: Store, input: { userId: string; phone: string; name: string; roleName: string; email: string; password: string; applicationId: string }): Promise<void> {
  const usaha = await businessName(store);
  const link = adminBase();
  const body = await renderMessage(store, 'STAFF_APPROVED', { nama: input.name, jabatan: input.roleName, email: input.email, password: input.password, link, usaha });
  await notify(store, { type: 'USER', id: input.userId, phone: input.phone }, {
    kind: 'STAFF_APPROVED', dedupeKey: 'staff-approved:' + input.applicationId, whatsappBody: body,
    pushTitle: 'Pendaftaran Disetujui', pushBody: 'Pendaftaran Anda disetujui. Masuk lalu segera pasang password baru.', pushUrl: link,
    entityType: 'staff_application', entityId: input.applicationId, ttlHours: 72,
  });
}
