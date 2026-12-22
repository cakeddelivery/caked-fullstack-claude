import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { normalizeWhatsapp } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { MESSAGE_TEMPLATES } from './templates.js';

type Store = Database | Transaction;

export const EXTRA_RECIPIENTS_KEY = 'whatsapp_extra_recipients';
const MAX_RECIPIENTS = 10;

/**
 * Cak Ed, 22 Des 2026: besides the staff accounts that hold the permission, the Owner may add extra WhatsApp numbers (for example his own)
 * and choose, per number, which admin notices (top-up, klaim TF, refund, ...) that number receives. The numbers are plain phone numbers, not accounts.
 */
export type ExtraRecipient = { id: string; name: string; phone: string; kinds: string[] };

/** The admin notices that can be forwarded: every template whose code starts with ADMIN_ (the ones sent through queueAdminNotice). */
export const FORWARDABLE_KINDS: { kind: string; label: string }[] = Object.entries(MESSAGE_TEMPLATES)
  .filter(([code]) => code.startsWith('ADMIN_'))
  .map(([code, template]) => ({ kind: code, label: template.label }));
const forwardable = new Set(FORWARDABLE_KINDS.map((item) => item.kind));

/** Bawaan untuk nomor baru: pengajuan uang driver, yaitu yang diminta Cak Ed. */
export const DEFAULT_FORWARD_KINDS = ['ADMIN_NEW_DEPOSIT', 'ADMIN_NEW_CLAIM', 'ADMIN_NEW_REFUND'];

export async function readExtraRecipients(store: Store): Promise<ExtraRecipient[]> {
  const [row] = await store.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, EXTRA_RECIPIENTS_KEY));
  const list = (row?.value as { recipients?: unknown } | undefined)?.recipients;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item): ExtraRecipient[] => {
    const entry = item as Partial<ExtraRecipient>;
    if (typeof entry?.id !== 'string' || typeof entry.phone !== 'string' || !Array.isArray(entry.kinds)) return [];
    return [{ id: entry.id, name: typeof entry.name === 'string' ? entry.name : '', phone: entry.phone, kinds: entry.kinds.filter((kind): kind is string => typeof kind === 'string' && forwardable.has(kind)) }];
  });
}

/** Extra numbers that asked for this kind of notice. */
export async function extraRecipientsFor(store: Store, kind: string): Promise<ExtraRecipient[]> {
  return (await readExtraRecipients(store)).filter((recipient) => recipient.kinds.includes(kind));
}

const phoneSchema = z.string().trim().min(8).max(30).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, 'Nomor WhatsApp tidak valid.'));
const putSchema = z.object({
  recipients: z.array(z.object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(60),
    phone: phoneSchema,
    kinds: z.array(z.string().refine((kind) => forwardable.has(kind), 'Jenis notifikasi tidak dikenal.')).max(50),
  }).strict()).max(MAX_RECIPIENTS),
}).strict();

export function registerExtraRecipients(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const view = async () => ({ recipients: await readExtraRecipients(db), kinds: FORWARDABLE_KINDS, default_kinds: DEFAULT_FORWARD_KINDS, max: MAX_RECIPIENTS });

  app.get('/api/v1/admin/settings/whatsapp-recipients', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
    return envelope(request, await view());
  });

  app.put('/api/v1/admin/settings/whatsapp-recipients', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage', true);
    const input = putSchema.parse(request.body);
    const phones = input.recipients.map((item) => item.phone);
    if (new Set(phones).size !== phones.length) throw new AppError(422, 'VALIDATION_FAILED', 'Nomor yang sama tidak boleh dimasukkan dua kali.');
    const next: ExtraRecipient[] = input.recipients.map((item) => ({ id: item.id ?? crypto.randomUUID(), name: item.name, phone: item.phone, kinds: [...new Set(item.kinds)].sort() }));
    await db.transaction(async (tx) => {
      const before = await readExtraRecipients(tx);
      await tx.insert(appSettings).values({ key: EXTRA_RECIPIENTS_KEY, value: { recipients: next }, updatedBy: actor.user.id })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: { recipients: next }, updatedBy: actor.user.id, updatedAt: new Date() } });
      await writeAudit(tx, { actorId: actor.user.id, action: 'settings.whatsapp_recipients.updated', entityType: 'app_setting', entityId: null, correlationId: request.id,
        before: { recipients: before.map((item) => ({ name: item.name, kinds: item.kinds })) }, after: { recipients: next.map((item) => ({ name: item.name, kinds: item.kinds })) } });
    });
    return envelope(request, await view());
  });
}
