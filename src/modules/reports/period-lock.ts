import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { accountReconciliations, appSettings } from '../../db/schema.js';
import { findActiveSaldoAccount } from '../finance/accounts.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

/**
 * Tutup Buku (audit B7, Owner 12 Nov 2026): every day up to and including this date is closed. Pengeluaran and
 * Pemasukan dated in a closed period cannot be added or voided, so a finished month's Laba Rugi cannot change silently.
 * Only the Owner moves the date (forward to close, back to reopen); every change is audited.
 */
export const BOOKS_LOCK_KEY = 'books_locked_through';

export async function booksLockedThrough(db: Database | Transaction): Promise<string | null> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, BOOKS_LOCK_KEY));
  return typeof row?.value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.value) ? row.value : null;
}

/** Throws when `date` falls in a closed period. */
export async function assertPeriodOpen(db: Database | Transaction, date: string) {
  const lockedThrough = await booksLockedThrough(db);
  if (lockedThrough && date <= lockedThrough) {
    throw new AppError(422, 'PERIOD_LOCKED', 'Buku sampai ' + lockedThrough + ' sudah ditutup. Catat dengan tanggal sesudahnya, atau minta Owner membuka tutup buku.', { locked_through: lockedThrough });
  }
}

// Tutup Buku mensyaratkan Crosscheck rekening Saldo dengan Tanggal Potong yang sama (audit alokasi dana, 21 Des 2026). Peringatan, bukan blokir: Owner boleh melanjutkan tanpa crosscheck.
const setSchema = z.object({ locked_through: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), confirm_without_crosscheck: z.boolean().optional() }).strict();

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerPeriodLockRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });

  app.get('/api/v1/admin/period-lock', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'settlements.adjust');
    return envelope(request, { locked_through: await booksLockedThrough(db) });
  });

  app.put('/api/v1/admin/period-lock', async (request) => {
    const principal = await authenticate(request);
    const input = setSchema.parse(request.body);
    return envelope(request, await db.transaction(async (tx) => {
      const actor = await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage', true);
      if (input.locked_through && input.locked_through >= businessDate()) throw new AppError(422, 'PERIOD_NOT_ENDED', 'Tutup buku hanya untuk tanggal yang sudah lewat (paling akhir kemarin).');
      const before = await booksLockedThrough(tx);
      if (input.locked_through && (!before || input.locked_through > before) && !input.confirm_without_crosscheck) {
        const saldo = await findActiveSaldoAccount(tx);
        if (saldo) {
          const [check] = await tx.select({ id: accountReconciliations.id }).from(accountReconciliations).where(and(eq(accountReconciliations.accountId, saldo.id), eq(accountReconciliations.businessDate, input.locked_through))).limit(1);
          if (!check) throw new AppError(409, 'CROSSCHECK_MISSING', 'Belum ada Crosscheck saldo bank dengan Tanggal Potong ' + input.locked_through + '. Sebaiknya lakukan Crosscheck di Keuangan > Rekening dulu supaya saldo buku sama dengan bank sebelum buku ditutup. Tetap tutup buku tanpa Crosscheck?', { locked_through: input.locked_through });
        }
      }
      if (input.locked_through) {
        await tx.insert(appSettings).values({ key: BOOKS_LOCK_KEY, value: input.locked_through, updatedBy: actor.user.id })
          .onConflictDoUpdate({ target: appSettings.key, set: { value: input.locked_through, updatedBy: actor.user.id, updatedAt: new Date() } });
      } else {
        await tx.delete(appSettings).where(eq(appSettings.key, BOOKS_LOCK_KEY));
      }
      await writeAudit(tx, { correlationId: request.id, actorId: actor.user.id, action: 'reports.period_lock.changed', entityType: 'app_setting', entityId: null, before: { locked_through: before }, after: { locked_through: input.locked_through } });
      return { locked_through: input.locked_through };
    }));
  });
}
