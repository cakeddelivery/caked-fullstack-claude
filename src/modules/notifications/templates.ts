import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { messageTemplates } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

type Store = Database | Transaction;
type Authenticate = (request: FastifyRequest) => Promise<Principal>;

/**
 * The automatic WhatsApp messages that reach a customer, and their default text (Owner, 6 Okt 2026). The Owner can edit the
 * text; the placeholders in braces are filled in when the message is queued. Unknown placeholders are refused on save.
 */
export const MESSAGE_TEMPLATES = {
  INVOICE_READY: {
    label: 'Invoice siap (order selesai)',
    placeholders: ['nama', 'kode_order', 'driver', 'link', 'usaha'] as const,
    body: 'Halo {nama}, pesanan {kode_order} sudah selesai diantar{driver}.\nLihat invoice dan klaim gratis ongkir Anda di:\n{link}\nTerima kasih telah memakai {usaha}.',
  },
  CHAT_MESSAGE: {
    label: 'Pesan baru dari driver',
    placeholders: ['nama', 'kode_order', 'link'] as const,
    body: 'Halo {nama}, ada pesan baru dari driver untuk pesanan {kode_order}. Buka link invoice Anda untuk membalas: {link}',
  },
} as const;

export type TemplateCode = keyof typeof MESSAGE_TEMPLATES;

/** The text to send: the Owner's saved version when there is one, else the default; placeholders are filled from `values`. */
export async function renderMessage(store: Store, code: TemplateCode, values: Record<string, string>): Promise<string> {
  const [row] = await store.select({ body: messageTemplates.body }).from(messageTemplates).where(eq(messageTemplates.code, code));
  const body: string = row?.body ?? MESSAGE_TEMPLATES[code].body;
  return body.replace(/\{(\w+)\}/g, (_match, key: string) => values[key] ?? '');
}

/** Lists the templates with their saved text. Owner only; the same route handles the save. */
export function registerTemplateRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate): void {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });

  app.get('/api/v1/admin/message-templates', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
    const rows = await db.select().from(messageTemplates);
    const saved = new Map(rows.map((row) => [row.code, row]));
    return envelope(request, Object.entries(MESSAGE_TEMPLATES).map(([code, def]) => ({
      code, label: def.label, placeholders: def.placeholders, body: saved.get(code)?.body ?? def.body, is_custom: saved.has(code),
    })));
  });

  app.put('/api/v1/admin/message-templates/:code', async (request) => {
    const principal = await authenticate(request);
    const { code } = z.object({ code: z.enum(Object.keys(MESSAGE_TEMPLATES) as [TemplateCode, ...TemplateCode[]]) }).parse(request.params);
    const input = z.object({ body: z.string().trim().min(10, 'Teks pesan minimal 10 karakter.').max(1000) }).strict().parse(request.body);
    const def = MESSAGE_TEMPLATES[code];
    const unknown = [...input.body.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!).filter((key) => !(def.placeholders as readonly string[]).includes(key));
    if (unknown.length) throw new AppError(422, 'VALIDATION_ERROR', 'Placeholder tidak dikenal: ' + unknown.map((key) => '{' + key + '}').join(', ') + '.');
    return db.transaction(async (tx) => {
      await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage');
      const [before] = await tx.select().from(messageTemplates).where(eq(messageTemplates.code, code));
      const now = new Date();
      await tx.insert(messageTemplates).values({ code, body: input.body, updatedAt: now, updatedBy: principal.userId })
        .onConflictDoUpdate({ target: messageTemplates.code, set: { body: input.body, updatedAt: now, updatedBy: principal.userId } });
      await writeAudit(tx, { correlationId: request.id, actorId: principal.userId, action: 'message_template.updated', entityType: 'message_template', entityId: null, before: { code, body: before?.body ?? def.body }, after: { code, body: input.body } });
      return envelope(request, { code, body: input.body, is_custom: true });
    });
  });
}
