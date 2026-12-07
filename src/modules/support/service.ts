import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, ilike, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import type { Database, Transaction } from '../../db/client.js';
import { drivers, orders, supportMessages, supportRequests, supportStatusEvents, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeCursor, pageOf, pageQuery, pageOffset } from '../../shared/pagination.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { renderMessage } from '../notifications/templates.js';
import { businessName, notify, portalUrlFor, queueAdminNotice } from '../notifications/triggers.js';
import { assertInvoiceOwner, requireCustomerSession, resolvePortalOrder } from '../portal/service.js';
import { refreshDriverQuality } from '../ratings/quality.js';
import { authorize } from '../rbac/policy.js';

/**
 * Customer support from the invoice page (AC-CUS-012). The invoice link alone is not enough (Cak Ed, 1 Des 2026): like rating and the
 * free-shipping claim, it needs a signed-in customer whose WhatsApp number owns the order, who only reads and writes the requests of that order. Admin reads with
 * `orders.read.all` and handles with `orders.correct` (Owner and Ops Admin).
 */
export const CATEGORY_LABEL: Record<string, string> = { KETERLAMBATAN: 'Keterlambatan', BARANG: 'Barang', DRIVER: 'Driver', PEMBAYARAN: 'Pembayaran', LAINNYA: 'Lainnya' };
/** A customer can keep this many unresolved requests per order; more would only be a way to flood the admin. */
const MAX_OPEN_PER_ORDER = 3;
/** A resolved request can be reopened by the customer for this long; after that the customer starts a new one. */
const REOPEN_WINDOW_DAYS = 7;

const message = z.string().trim().min(5, 'Tulis keluhan minimal 5 karakter.').max(1000, 'Pesan maksimal 1000 karakter.');
export const COMPLAINT_TARGET_LABEL: Record<string, string> = { DRIVER: 'Driver', ADMIN: 'Admin', COMPANY: 'Cak Ed Delivery' };
export const createSchema = z.object({ category: z.enum(['KETERLAMBATAN', 'BARANG', 'DRIVER', 'PEMBAYARAN', 'LAINNYA']), target: z.enum(['DRIVER', 'ADMIN', 'COMPANY']).optional(), message }).strict();
export const replySchema = z.object({ body: message }).strict();
const statusSchema = z.object({ status: z.enum(['IN_PROGRESS', 'RESOLVED']), driver_fault: z.boolean().optional(), note: z.string().trim().min(3, 'Catatan penyelesaian wajib diisi.').max(500).optional() }).strict()
  .refine((value) => value.status !== 'RESOLVED' || value.note, { path: ['note'], message: 'Catatan penyelesaian wajib diisi.' });
const listQuery = pageQuery.extend({ status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'ACTIVE']).default('ACTIVE'), q: z.string().trim().max(80).optional() });
const like = (value: string) => '%' + value.replace(/[%_\\]/g, '') + '%';
const token = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const limit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

type Store = Database | Transaction;

export function createSupportService(db: Database, config: Config) {
  async function nextCode(tx: Transaction): Promise<string> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('code:CS'))`);
    const stamp = businessDate().replaceAll('-', '').slice(2);
    const [row] = await tx.select({ total: sql<number>`count(*)::int` }).from(supportRequests).where(sql`${supportRequests.requestCode} like ${'CS-' + stamp + '-%'}`);
    return 'CS-' + stamp + '-' + String((row?.total ?? 0) + 1).padStart(4, '0');
  }

  async function thread(store: Store, requestIds: string[]) {
    if (!requestIds.length) return new Map<string, { sender: string; body: string; at: Date }[]>();
    const rows = await store.select({ requestId: supportMessages.requestId, sender: supportMessages.senderType, body: supportMessages.body, at: supportMessages.createdAt }).from(supportMessages)
      .where(inArray(supportMessages.requestId, requestIds)).orderBy(asc(supportMessages.createdAt));
    const byRequest = new Map<string, { sender: string; body: string; at: Date }[]>();
    for (const row of rows) byRequest.set(row.requestId, [...(byRequest.get(row.requestId) ?? []), { sender: row.sender, body: row.body, at: row.at }]);
    return byRequest;
  }

  async function logStatus(tx: Store, requestId: string, from: string | null, to: string, actor: { type: 'CUSTOMER' | 'ADMIN'; userId?: string | null }, note?: string | null) {
    await tx.insert(supportStatusEvents).values({ requestId, fromStatus: from, toStatus: to, actorType: actor.type, actorUserId: actor.userId ?? null, note: note ?? null });
  }

  const customerView = (row: typeof supportRequests.$inferSelect, messages: { sender: string; body: string; at: Date }[]) => ({
    id: row.id, request_code: row.requestCode, category: row.category, category_label: CATEGORY_LABEL[row.category] ?? row.category, status: row.status,
    created_at: row.createdAt, resolved_at: row.resolvedAt, resolution_note: row.status === 'RESOLVED' ? row.resolutionNote : null,
    can_reply: row.status !== 'RESOLVED' || Boolean(row.resolvedAt && row.resolvedAt.getTime() > Date.now() - REOPEN_WINDOW_DAYS * 86_400_000),
    messages: messages.map((entry) => ({ from: entry.sender === 'CUSTOMER' ? 'CUSTOMER' : 'ADMIN', body: entry.body, at: entry.at })),
  });

  return {
    // ---- Customer side (through the invoice link) -----------------------------------------------------------
    async customerList(principal: Principal, tokenValue: string) {
      const order = await resolvePortalOrder(db, config, tokenValue);
      assertInvoiceOwner(order, principal);
      const rows = await db.select().from(supportRequests).where(and(eq(supportRequests.orderId, order.id), isNull(supportRequests.deletedAt))).orderBy(desc(supportRequests.createdAt));
      const messages = await thread(db, rows.map((row) => row.id));
      return { open_limit: MAX_OPEN_PER_ORDER, requests: rows.map((row) => customerView(row, messages.get(row.id) ?? [])) };
    },

    async customerCreate(principal: Principal, tokenValue: string, input: z.infer<typeof createSchema>, requestId: string) {
      const order = await resolvePortalOrder(db, config, tokenValue);
      assertInvoiceOwner(order, principal);
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'support:' + order.id}))`);
        const [open] = await tx.select({ total: sql<number>`count(*)::int` }).from(supportRequests).where(and(eq(supportRequests.orderId, order.id), sql`${supportRequests.status} <> 'RESOLVED'`));
        if ((open?.total ?? 0) >= MAX_OPEN_PER_ORDER) throw new AppError(429, 'SUPPORT_LIMIT', 'Masih ada ' + MAX_OPEN_PER_ORDER + ' keluhan yang belum selesai untuk pesanan ini. Tunggu balasan tim kami.');
        const code = await nextCode(tx);
        const [row] = await tx.insert(supportRequests).values({ requestCode: code, orderId: order.id, customerId: order.customerId, driverId: order.assignedDriverId, category: input.category, complaintTarget: input.target ?? (input.category === 'DRIVER' ? 'DRIVER' : null), awaitingAdminSince: new Date() }).returning();
        if (row!.complaintTarget === 'DRIVER' && order.assignedDriverId) await refreshDriverQuality(tx, [order.assignedDriverId]);
        await tx.insert(supportMessages).values({ requestId: row!.id, senderType: 'CUSTOMER', body: input.message });
        await logStatus(tx, row!.id, null, 'OPEN', { type: 'CUSTOMER' });
        await queueAdminNotice(tx, {
          permission: 'orders.correct', template: 'ADMIN_NEW_SUPPORT', pushTitle: 'Keluhan Pelanggan', pushBody: 'Keluhan ' + code + ' untuk order ' + order.orderCode + ' menunggu dibalas.', path: '/bantuan',
          values: { nama: order.customerNameSnapshot, nomor: code, kode_order: order.orderCode, kategori: CATEGORY_LABEL[input.category] ?? input.category }, dedupeKey: 'support-new:' + row!.id, entityType: 'support_request', entityId: row!.id,
        });
        await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'support.created', entityType: 'support_request', entityId: row!.id, after: { request_code: code, order_id: order.id, category: input.category, target: row!.complaintTarget } });
        return customerView(row!, [{ sender: 'CUSTOMER', body: input.message, at: new Date() }]);
      });
    },

    async customerReply(principal: Principal, tokenValue: string, id: string, input: z.infer<typeof replySchema>, requestId: string) {
      const order = await resolvePortalOrder(db, config, tokenValue);
      assertInvoiceOwner(order, principal);
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(supportRequests).where(and(eq(supportRequests.id, id), eq(supportRequests.orderId, order.id), isNull(supportRequests.deletedAt))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Keluhan tidak ditemukan.');
        const reopened = row.status === 'RESOLVED';
        if (reopened && !(row.resolvedAt && row.resolvedAt.getTime() > Date.now() - REOPEN_WINDOW_DAYS * 86_400_000)) throw new AppError(422, 'SUPPORT_CLOSED', 'Keluhan ini sudah selesai lebih dari ' + REOPEN_WINDOW_DAYS + ' hari. Buat keluhan baru.');
        await tx.insert(supportMessages).values({ requestId: row.id, senderType: 'CUSTOMER', body: input.body });
        const now = new Date();
        await tx.update(supportRequests).set({ awaitingAdminSince: row.awaitingAdminSince ?? now, updatedAt: now, ...(reopened ? { status: 'OPEN', resolvedAt: null, resolvedBy: null } : {}) }).where(eq(supportRequests.id, row.id));
        if (reopened) await logStatus(tx, row.id, 'RESOLVED', 'OPEN', { type: 'CUSTOMER' }, 'Dibuka lagi oleh pelanggan');
        await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'support.customer_replied', entityType: 'support_request', entityId: row.id, after: { reopened } });
        return { ok: true, reopened };
      });
    },

    // ---- Admin side ------------------------------------------------------------------------------------------
    async adminList(principal: Principal, query: z.infer<typeof listQuery>) {
      await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
      const cursor = decodeCursor(query.cursor);
      const statusFilter = query.status === 'ACTIVE' ? sql`${supportRequests.status} <> 'RESOLVED'` : eq(supportRequests.status, query.status);
      const rows = await db.select({
        id: supportRequests.id, code: supportRequests.requestCode, category: supportRequests.category, target: supportRequests.complaintTarget, status: supportRequests.status, createdAt: supportRequests.createdAt, awaiting: supportRequests.awaitingAdminSince,
        orderCode: orders.orderCode, customer: orders.customerNameSnapshot, driverName: users.displayName, driverCode: drivers.driverCode,
      }).from(supportRequests).innerJoin(orders, eq(orders.id, supportRequests.orderId)).leftJoin(drivers, eq(drivers.id, supportRequests.driverId)).leftJoin(users, eq(users.id, drivers.userId))
        .where(and(isNull(supportRequests.deletedAt), statusFilter,
          query.q ? or(ilike(supportRequests.requestCode, like(query.q)), ilike(orders.orderCode, like(query.q)), ilike(orders.customerNameSnapshot, like(query.q))) : undefined,
          cursor ? or(lt(supportRequests.createdAt, new Date(cursor.t)), and(eq(supportRequests.createdAt, new Date(cursor.t)), lt(supportRequests.id, cursor.id))) : undefined))
        .orderBy(desc(supportRequests.createdAt), desc(supportRequests.id)).limit(query.limit + 1).offset(pageOffset(query));
      const page = pageOf(rows, query.limit, (row) => ({ t: row.createdAt.toISOString(), id: row.id }));
      const scope = and(isNull(supportRequests.deletedAt), query.q ? or(ilike(supportRequests.requestCode, like(query.q)), ilike(orders.orderCode, like(query.q)), ilike(orders.customerNameSnapshot, like(query.q))) : undefined);
      const byStatus = (await db.select({ key: supportRequests.status, total: sql<number>`count(*)::int` }).from(supportRequests).innerJoin(orders, eq(orders.id, supportRequests.orderId)).where(scope).groupBy(supportRequests.status));
      const counts: Record<string, number> = { ACTIVE: 0 };
      for (const item of byStatus) { counts[item.key] = item.total; if (item.key !== 'RESOLVED') counts.ACTIVE! += item.total; }
      page.page = { ...page.page, counts } as typeof page.page;
      const last = await thread(db, page.data.map((row) => row.id));
      const now = Date.now();
      return {
        data: page.data.map((row) => ({
          id: row.id, request_code: row.code, category: row.category, category_label: CATEGORY_LABEL[row.category] ?? row.category, target: row.target, target_label: row.target ? COMPLAINT_TARGET_LABEL[row.target] ?? row.target : null, status: row.status, created_at: row.createdAt,
          order_code: row.orderCode, customer_name: row.customer, driver_name: row.driverName, driver_code: row.driverCode,
          awaiting_reply: Boolean(row.awaiting) && row.status !== 'RESOLVED', waiting_minutes: row.awaiting && row.status !== 'RESOLVED' ? Math.max(0, Math.floor((now - row.awaiting.getTime()) / 60_000)) : null,
          last_message: last.get(row.id)?.at(-1)?.body ?? null,
        })),
        page: page.page,
      };
    },

    async adminDetail(principal: Principal, id: string) {
      await authorize(db, principal.userId, principal.sessionId, 'orders.read.all');
      const [row] = await db.select({ request: supportRequests, orderCode: orders.orderCode, orderStatus: orders.status, customer: orders.customerNameSnapshot, whatsapp: orders.customerWhatsappSnapshot, driverName: users.displayName, driverCode: drivers.driverCode })
        .from(supportRequests).innerJoin(orders, eq(orders.id, supportRequests.orderId)).leftJoin(drivers, eq(drivers.id, supportRequests.driverId)).leftJoin(users, eq(users.id, drivers.userId))
        .where(and(eq(supportRequests.id, id), isNull(supportRequests.deletedAt)));
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Keluhan tidak ditemukan.');
      const messages = (await thread(db, [id])).get(id) ?? [];
      const events = await db.select({ from: supportStatusEvents.fromStatus, to: supportStatusEvents.toStatus, actor: supportStatusEvents.actorType, note: supportStatusEvents.note, at: supportStatusEvents.occurredAt }).from(supportStatusEvents).where(eq(supportStatusEvents.requestId, id)).orderBy(asc(supportStatusEvents.occurredAt));
      return {
        id, request_code: row.request.requestCode, category: row.request.category, category_label: CATEGORY_LABEL[row.request.category] ?? row.request.category, target: row.request.complaintTarget, target_label: row.request.complaintTarget ? COMPLAINT_TARGET_LABEL[row.request.complaintTarget] ?? row.request.complaintTarget : null, driver_fault: row.request.driverFault, status: row.request.status, created_at: row.request.createdAt,
        resolution_note: row.request.resolutionNote, resolved_at: row.request.resolvedAt, awaiting_reply: Boolean(row.request.awaitingAdminSince) && row.request.status !== 'RESOLVED',
        order: { id: row.request.orderId, order_code: row.orderCode, status: row.orderStatus }, customer: { name: row.customer, whatsapp_number: row.whatsapp },
        driver: row.driverName ? { name: row.driverName, driver_code: row.driverCode } : null,
        messages: messages.map((entry) => ({ from: entry.sender, body: entry.body, at: entry.at })), events,
      };
    },

    async adminReply(principal: Principal, id: string, input: z.infer<typeof replySchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'orders.correct');
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(supportRequests).where(and(eq(supportRequests.id, id), isNull(supportRequests.deletedAt))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Keluhan tidak ditemukan.');
        if (row.status === 'RESOLVED') throw new AppError(422, 'SUPPORT_CLOSED', 'Keluhan sudah selesai. Pelanggan harus membukanya lagi untuk melanjutkan.');
        await tx.insert(supportMessages).values({ requestId: id, senderType: 'ADMIN', senderUserId: actor.user.id, body: input.body });
        const now = new Date();
        await tx.update(supportRequests).set({ awaitingAdminSince: null, updatedAt: now, assignedTo: row.assignedTo ?? actor.user.id, ...(row.status === 'OPEN' ? { status: 'IN_PROGRESS' } : {}) }).where(eq(supportRequests.id, id));
        if (row.status === 'OPEN') await logStatus(tx, id, 'OPEN', 'IN_PROGRESS', { type: 'ADMIN', userId: actor.user.id });
        const [order] = await tx.select().from(orders).where(eq(orders.id, row.orderId));
        const url = order ? await portalUrlFor(tx, { tokenSecret: config.tokenSecret, baseUrl: config.allowedOrigin }, order.id, false) : null;
        if (order && url) {
          const name = await businessName(tx);
          await notify(tx, { type: 'ORDER', id: order.id, phone: order.customerWhatsappSnapshot }, {
            kind: 'SUPPORT_REPLY', dedupeKey: 'support-reply:' + id + ':' + now.getTime(), pushTitle: 'Balasan Keluhan', pushBody: 'Tim ' + name + ' membalas keluhan ' + row.requestCode + '. Ketuk untuk membaca.', pushUrl: url,
            whatsappBody: await renderMessage(tx, 'SUPPORT_REPLY', { nama: order.customerNameSnapshot, nomor: row.requestCode, kode_order: order.orderCode, link: url, usaha: name }), entityType: 'support_request', entityId: id, ttlHours: 72,
          });
        }
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'support.admin_replied', entityType: 'support_request', entityId: id });
        return { ok: true };
      });
    },

    async adminSetStatus(principal: Principal, id: string, input: z.infer<typeof statusSchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'orders.correct');
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(supportRequests).where(and(eq(supportRequests.id, id), isNull(supportRequests.deletedAt))).for('update');
        if (!row) throw new AppError(404, 'NOT_FOUND', 'Keluhan tidak ditemukan.');
        if (row.status === input.status) throw new AppError(409, 'STATUS_UNCHANGED', 'Status keluhan sudah ' + input.status + '.');
        const now = new Date();
        const resolved = input.status === 'RESOLVED';
        await tx.update(supportRequests).set({
          status: input.status, updatedAt: now, assignedTo: row.assignedTo ?? actor.user.id,
          ...(resolved ? { resolvedAt: now, resolvedBy: actor.user.id, resolutionNote: input.note ?? null, awaitingAdminSince: null, ...(row.complaintTarget === 'DRIVER' && input.driver_fault !== undefined ? { driverFault: input.driver_fault } : {}) } : { resolvedAt: null, resolvedBy: null }),
        }).where(eq(supportRequests.id, id));
        if (row.complaintTarget === 'DRIVER' && row.driverId) await refreshDriverQuality(tx, [row.driverId]);
        await logStatus(tx, id, row.status, input.status, { type: 'ADMIN', userId: actor.user.id }, input.note);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'support.status_changed', entityType: 'support_request', entityId: id, before: { status: row.status }, after: { status: input.status, ...(input.driver_fault !== undefined ? { driver_fault: input.driver_fault } : {}) } });
        return { ok: true, status: input.status };
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerSupportRoutes(app: FastifyInstance, db: Database, config: Config, authenticate: Authenticate) {
  const service = createSupportService(db, config);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const idParam = z.object({ id: z.string().uuid() });
  const customer = (request: FastifyRequest) => requireCustomerSession(authenticate, request, 'menghubungi kami');

  app.get('/api/v1/public/orders/:token/support', limit, async (request) => envelope(request, await service.customerList(await customer(request), token.parse(request.params).token)));
  app.post('/api/v1/public/orders/:token/support', limit, async (request) => envelope(request, await service.customerCreate(await customer(request), token.parse(request.params).token, createSchema.parse(request.body), request.id)));
  app.post('/api/v1/public/orders/:token/support/:id/messages', limit, async (request) => {
    const params = token.extend({ id: z.string().uuid() }).parse(request.params);
    return envelope(request, await service.customerReply(await customer(request), params.token, params.id, replySchema.parse(request.body), request.id));
  });

  app.get('/api/v1/admin/support-requests', async (request) => {
    const result = await service.adminList(await authenticate(request), listQuery.parse(request.query));
    return { data: result.data, meta: { request_id: request.id, page: result.page } };
  });
  app.get('/api/v1/admin/support-requests/:id', async (request) => envelope(request, await service.adminDetail(await authenticate(request), idParam.parse(request.params).id)));
  app.post('/api/v1/admin/support-requests/:id/messages', async (request) => envelope(request, await service.adminReply(await authenticate(request), idParam.parse(request.params).id, replySchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/support-requests/:id/status', async (request) => envelope(request, await service.adminSetStatus(await authenticate(request), idParam.parse(request.params).id, statusSchema.parse(request.body), request.id)));
  return service;
}
