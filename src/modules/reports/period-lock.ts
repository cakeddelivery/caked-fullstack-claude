import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings } from '../../db/schema.js';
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

const setSchema = z.object({ locked_through: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() }).strict();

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
