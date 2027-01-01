import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings, notificationOutbox } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { MESSAGE_TEMPLATES } from './templates.js';

export const WHATSAPP_SWITCHES_KEY = 'whatsapp_notification_switches';

/**
 * Cak Ed, 30 Nov 2026: the Fonnte quota runs out fast, so the Owner chooses which kinds of WhatsApp notification may be sent at all.
 * A kind that is switched off is simply not queued (no outbox row, no retry, nothing piling up as FAILED). Push notifications are
 * never affected. WhatsApp OTP codes do not go through the outbox and keep their own switch in the WhatsApp settings tab.
 */
export type WhatsappGroup = 'Pelanggan' | 'Driver' | 'Pendaftar Driver' | 'Admin Dan Owner' | 'Sistem';
type Entry = { kind: string; label: string; group: WhatsappGroup; /** Security notice: always on, cannot be switched off. */ locked?: true; /** Worth keeping on; the Owner may still switch it off. */ keepOn?: true };

const ADMIN_PREFIX = 'ADMIN_';
const templateLabel = (code: string): string => (MESSAGE_TEMPLATES as Record<string, { label: string }>)[code]?.label ?? code;

const fromTemplates: Entry[] = Object.keys(MESSAGE_TEMPLATES)
  // INVOICE_SHARE is the manual "Kirim via WhatsApp" button: it opens the sender's own WhatsApp and never uses the quota.
  .filter((code) => code !== 'INVOICE_SHARE' && code !== 'DRIVER_OUTLET_CONTACT')
  .map((code): Entry => {
    const group: WhatsappGroup = code.startsWith(ADMIN_PREFIX) ? 'Admin Dan Owner'
      : code === 'ORDER_ASSIGNED' || code === 'ORDER_OUTLET_PRICE_RISE' || code === 'ORDER_OUTLET_SECOND_CHANGE' || code === 'SUPPORT_REPLY' ? 'Pelanggan'
        : code.startsWith('DRIVER_INTERVIEW') || code === 'DRIVER_APPROVED' || code === 'STAFF_APPROVED' ? 'Pendaftar Driver' : 'Driver';
    return { kind: code, label: templateLabel(code), group, ...(code === 'DEPOSIT_APPROVED' || code === 'DEPOSIT_REJECTED' || code === 'CLAIM_PAID' || code === 'CLAIM_REJECTED' || code === 'REFUND_APPROVED' || code === 'REFUND_REJECTED' ? { keepOn: true as const } : {}) };
  });

export const WHATSAPP_CATALOG: Entry[] = [
  ...fromTemplates,
  { kind: 'CHAT_MESSAGE', label: 'Pesan chat baru dari invoice (ke driver dan merchant, bila tanpa push)', group: 'Driver' },
  { kind: 'PAYROLL_NEGATIVE_SALDO', label: 'Saldo menjadi negatif setelah penarikan gaji (ke staf)', group: 'Admin Dan Owner' },
  { kind: 'RAIN_REVIEWED', label: 'Hasil tinjauan charge hujan (ke driver)', group: 'Driver' },
  { kind: 'game_prize', label: 'Hadiah game balap bulanan (ke pelanggan pemenang)', group: 'Pelanggan' },
  { kind: 'DAILY_REPORT', label: 'Laporan harian (ke admin dan Owner)', group: 'Admin Dan Owner' },
  { kind: 'BALANCE_AUDIT', label: 'Peringatan audit saldo tidak cocok (ke Owner)', group: 'Sistem', keepOn: true },
  { kind: 'MONITOR_ALERT', label: 'Peringatan pemantauan server (ke Owner)', group: 'Sistem', keepOn: true },
  { kind: 'HEALTH', label: 'Peringatan kesehatan sistem: disk penuh, layanan mati (ke Owner)', group: 'Sistem', keepOn: true },
  { kind: 'STEP_UP_PIN_LOCKED', label: 'Peringatan keamanan: PIN verifikasi tambahan dikunci (ke pemilik akun)', group: 'Sistem', locked: true, keepOn: true },
];

/** Outbox kinds that belong to one catalog entry (health alerts are written as HEALTH_<something>). */
export function catalogKeyOf(kind: string): string { return kind.startsWith('HEALTH_') ? 'HEALTH' : kind; }
const entryOf = (key: string): Entry | undefined => WHATSAPP_CATALOG.find((entry) => entry.kind === key);

/** App notifications share the outbox but have no WhatsApp switch, so they are not in the catalog. */
const PUSH_ONLY: Record<string, string> = { MERCHANT_WA_LOGIN: 'Akun toko dimasuki lewat WhatsApp (ke merchant)', ANNOUNCEMENT: 'Pengumuman untuk driver', ORDER_PROGRESS: 'Kabar progres order ke pelanggan', ORDER_CHAT: 'Pesan chat driver ke pelanggan' };

/** What the message log calls an outbox row, so no screen shows the stored kind. */
export function outboxKindLabel(kind: string): string { return entryOf(catalogKeyOf(kind))?.label ?? PUSH_ONLY[kind] ?? 'Pesan lain'; }

type Store = Database | Transaction;

export async function disabledWhatsappKinds(store: Store): Promise<Set<string>> {
  const [row] = await store.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, WHATSAPP_SWITCHES_KEY));
  const list = (row?.value as { disabled?: unknown } | undefined)?.disabled;
  return new Set(Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : []);
}

/** True when the Owner switched this kind off. Locked (security) kinds and kinds outside the catalog are never blocked. */
export async function whatsappKindBlocked(store: Store, kind: string): Promise<boolean> {
  const key = catalogKeyOf(kind);
  const entry = entryOf(key);
  if (!entry || entry.locked) return false;
  return (await disabledWhatsappKinds(store)).has(key);
}

const kindsOf = (key: string): { exact: string[]; prefix: string | null } => (key === 'HEALTH' ? { exact: [], prefix: 'HEALTH_' } : { exact: [key], prefix: null });
const kindMatch = (key: string) => {
  const { exact, prefix } = kindsOf(key);
  return prefix ? sql`${notificationOutbox.kind} like ${prefix + '%'}` : inArray(notificationOutbox.kind, exact);
};

/** Messages already waiting for a kind that was just switched off are dropped, so they do not use quota or sit in the outbox. */
async function dropWaiting(tx: Store, key: string, statuses: ('PENDING' | 'FAILED')[]): Promise<number> {
  const rows = await tx.update(notificationOutbox).set({ status: 'EXPIRED', body: '', lastError: 'Dibatalkan: jenis notifikasi dinonaktifkan Owner.' })
    .where(and(eq(notificationOutbox.channel, 'WHATSAPP'), inArray(notificationOutbox.status, statuses), kindMatch(key))).returning({ id: notificationOutbox.id });
  return rows.length;
}

const putSchema = z.object({ changes: z.array(z.object({ kind: z.string().min(1).max(80), enabled: z.boolean() }).strict()).min(1).max(100) }).strict();
const cleanSchema = z.object({ include_failed: z.boolean().default(true) }).strict();

export function registerWhatsappSwitches(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const limit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

  async function view() {
    const disabled = await disabledWhatsappKinds(db);
    const now = Date.now();
    const rows = await db.select({
      kind: notificationOutbox.kind, status: notificationOutbox.status,
      sent7: sql<number>`count(*) filter (where ${notificationOutbox.status} = 'SENT' and ${notificationOutbox.createdAt} >= ${new Date(now - 7 * 86_400_000).toISOString()}::timestamptz)::int`,
      sent30: sql<number>`count(*) filter (where ${notificationOutbox.status} = 'SENT')::int`,
      total: sql<number>`count(*)::int`,
    }).from(notificationOutbox).where(and(eq(notificationOutbox.channel, 'WHATSAPP'), gte(notificationOutbox.createdAt, new Date(now - 30 * 86_400_000)))).groupBy(notificationOutbox.kind, notificationOutbox.status);
    const usage = new Map<string, { sent7: number; sent30: number; pending: number; failed: number }>();
    for (const row of rows) {
      const key = catalogKeyOf(row.kind);
      const item = usage.get(key) ?? { sent7: 0, sent30: 0, pending: 0, failed: 0 };
      item.sent7 += row.sent7; item.sent30 += row.sent30;
      if (row.status === 'PENDING') item.pending += row.total;
      if (row.status === 'FAILED') item.failed += row.total;
      usage.set(key, item);
    }
    const [meta] = await db.select({ updatedAt: appSettings.updatedAt, updatedBy: appSettings.updatedBy }).from(appSettings).where(eq(appSettings.key, WHATSAPP_SWITCHES_KEY));
    const items = WHATSAPP_CATALOG.map((entry) => {
      const used = usage.get(entry.kind) ?? { sent7: 0, sent30: 0, pending: 0, failed: 0 };
      return { kind: entry.kind, label: entry.label, group: entry.group, locked: Boolean(entry.locked), keep_on: Boolean(entry.keepOn), enabled: entry.locked ? true : !disabled.has(entry.kind), sent_7d: used.sent7, sent_30d: used.sent30, pending: used.pending, failed: used.failed };
    });
    return { items, updated_at: meta?.updatedAt ?? null };
  }

  app.get('/api/v1/admin/settings/whatsapp-notifications', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
    return envelope(request, await view());
  });

  app.put('/api/v1/admin/settings/whatsapp-notifications', limit, async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage', true);
    const { changes } = putSchema.parse(request.body);
    await db.transaction(async (tx) => {
      const before = await disabledWhatsappKinds(tx);
      const next = new Set(before);
      const dropped: Record<string, number> = {};
      for (const change of changes) {
        const entry = entryOf(change.kind);
        if (!entry || entry.locked) continue;
        if (change.enabled) next.delete(entry.kind);
        else { next.add(entry.kind); dropped[entry.kind] = await dropWaiting(tx, entry.kind, ['PENDING']); }
      }
      await tx.insert(appSettings).values({ key: WHATSAPP_SWITCHES_KEY, value: { disabled: [...next].sort() }, updatedBy: actor.user.id })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: { disabled: [...next].sort() }, updatedBy: actor.user.id, updatedAt: new Date() } });
      await writeAudit(tx, { actorId: actor.user.id, action: 'settings.whatsapp_notifications.updated', entityType: 'app_setting', entityId: null, correlationId: request.id,
        before: { disabled: [...before].sort() }, after: { disabled: [...next].sort(), pending_cancelled: dropped } });
    });
    return envelope(request, await view());
  });

  /** One tap to clear the backlog (waiting and, by default, failed WhatsApp messages) so the system health check turns green again. */
  app.post('/api/v1/admin/settings/whatsapp-notifications/clear-backlog', limit, async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage', true);
    const { include_failed } = cleanSchema.parse(request.body ?? {});
    const statuses: ('PENDING' | 'FAILED')[] = include_failed ? ['PENDING', 'FAILED'] : ['PENDING'];
    const cleared = await db.transaction(async (tx) => {
      // Security notices (locked kinds) are kept.
      const locked = WHATSAPP_CATALOG.filter((entry) => entry.locked).map((entry) => entry.kind);
      const rows = await tx.update(notificationOutbox).set({ status: 'EXPIRED', body: '', lastError: 'Dibersihkan Owner dari antrean WhatsApp.' })
        .where(and(eq(notificationOutbox.channel, 'WHATSAPP'), inArray(notificationOutbox.status, statuses), sql`${notificationOutbox.kind} not in (${sql.join(locked.map((kind) => sql`${kind}`), sql`, `)})`)).returning({ id: notificationOutbox.id });
      await writeAudit(tx, { actorId: actor.user.id, action: 'settings.whatsapp_notifications.backlog_cleared', entityType: 'app_setting', entityId: null, correlationId: request.id, before: null, after: { cleared: rows.length, include_failed } });
      return rows.length;
    });
    return envelope(request, { cleared, ...(await view()) });
  });
}
