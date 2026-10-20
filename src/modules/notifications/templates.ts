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
 * Every automatic WhatsApp message the app sends, to a customer or a driver, and its default text (Owner, 6 & 7 Okt 2026).
 * The Owner can edit the text; the placeholders in braces are filled in when the message is queued. Unknown placeholders
 * are refused on save, so a template can never be broken into sending something the code does not expect.
 */
export const MESSAGE_TEMPLATES = {
  INVOICE_READY: {
    label: 'Invoice siap (ke pelanggan, order selesai)',
    placeholders: ['nama', 'kode_order', 'driver', 'link', 'usaha'] as const,
    body: 'Halo {nama}, pesanan {kode_order} sudah selesai diantar{driver}.\nLihat invoice dan klaim gratis ongkir Anda di:\n{link}\nTerima kasih telah memakai {usaha}.',
  },
  DRIVER_INTERVIEW_INVITE: {
    label: 'Undangan interview (ke pendaftar driver)',
    placeholders: ['nama', 'hari', 'tanggal', 'jam', 'lokasi', 'usaha'] as const,
    body: 'Halo {nama}, pendaftaran Anda sebagai driver {usaha} sudah kami periksa. Kami mengundang Anda interview pada {hari}, {tanggal} pukul {jam} WIB di {lokasi}. Mohon hadir tepat waktu dan membawa KTP, SIM, dan STNK asli.',
  },
  INVOICE_SHARE: {
    label: 'Kirim invoice (dari driver atau admin lewat tombol WhatsApp, ke pelanggan)',
    placeholders: ['nama', 'kode_order', 'link', 'usaha'] as const,
    body: 'Halo {nama}, berikut invoice pesanan Anda di Cak Ed ({kode_order}): {link}',
  },
  CHAT_MESSAGE: {
    label: 'Pesan baru dari driver (ke pelanggan)',
    placeholders: ['nama', 'kode_order', 'link'] as const,
    body: 'Halo {nama}, ada pesan baru dari driver untuk pesanan {kode_order}. Buka link invoice Anda untuk membalas: {link}',
  },
  DEPOSIT_APPROVED: {
    label: 'Top-up disetujui (ke driver)',
    placeholders: ['nama', 'nomor', 'nominal', 'saldo', 'usaha'] as const,
    body: 'Halo {nama}, top-up {nomor} sebesar {nominal} sudah diverifikasi. Saldo Anda sekarang {saldo}.\n— {usaha}',
  },
  DEPOSIT_REJECTED: {
    label: 'Top-up ditolak (ke driver)',
    placeholders: ['nama', 'nomor', 'catatan', 'usaha'] as const,
    body: 'Halo {nama}, top-up {nomor} ditolak{catatan}. Ajukan ulang dengan bukti transfer yang jelas.\n— {usaha}',
  },
  CLAIM_PAID: {
    label: 'Klaim transfer dibayar (ke driver)',
    placeholders: ['nama', 'nomor', 'nominal', 'usaha'] as const,
    body: 'Halo {nama}, klaim transfer {nomor} sebesar {nominal} sudah dibayarkan ke rekening Anda. Cek bukti pembayaran di aplikasi.\n— {usaha}',
  },
  CLAIM_REJECTED: {
    label: 'Klaim transfer ditolak (ke driver)',
    placeholders: ['nama', 'nomor', 'catatan', 'usaha'] as const,
    body: 'Halo {nama}, klaim transfer {nomor} ditolak{catatan}. Ordernya kembali bisa diklaim setelah diperbaiki.\n— {usaha}',
  },
  REFUND_APPROVED: {
    label: 'Refund saldo resign disetujui (ke driver)',
    placeholders: ['nama', 'nomor', 'nominal', 'usaha'] as const,
    body: 'Halo {nama}, pengajuan resign dan refund saldo {nomor} sebesar {nominal} sudah disetujui dan ditransfer ke rekening Anda. Akun Anda sekarang nonaktif. Terima kasih atas kerja sama Anda selama ini di {usaha}.',
  },
  REFUND_REJECTED: {
    label: 'Refund saldo resign ditolak (ke driver)',
    placeholders: ['nama', 'nomor', 'catatan', 'usaha'] as const,
    body: 'Halo {nama}, pengajuan resign dan refund saldo {nomor} ditolak{catatan}. Akun Anda tetap aktif.\n— {usaha}',
  },
  CHANGE_APPROVED: {
    label: 'Perubahan data disetujui (ke driver)',
    placeholders: ['nama', 'usaha'] as const,
    body: 'Halo {nama}, perubahan data Anda sudah disetujui admin dan berlaku sekarang.\n— {usaha}',
  },
  CHANGE_REJECTED: {
    label: 'Perubahan data ditolak (ke driver)',
    placeholders: ['nama', 'catatan', 'usaha'] as const,
    body: 'Halo {nama}, perubahan data Anda ditolak admin{catatan}. Ajukan ulang bila perlu.\n— {usaha}',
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
