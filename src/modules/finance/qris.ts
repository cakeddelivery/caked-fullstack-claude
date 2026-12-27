import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { driverDeposits, drivers, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { businessDate } from '../../shared/time.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { emit, keys } from '../realtime/hub.js';
import { dayRange } from './daily-close.js';

/**
 * Top-up QRIS BRI belum cair (Cak Ed, 27 Des 2026). Verifikasi tetap menambah saldo driver dan mencatat uang masuk ke Rekening Saldo;
 * yang dicatat di sini hanya bagian yang belum benar-benar masuk di bank, supaya pencocokan saldo rekening tidak terlihat selisih.
 * Finance menandainya "sudah cair" setelah melihat mutasi bank.
 */
const approvedQris = and(eq(driverDeposits.status, 'APPROVED'), eq(driverDeposits.channel, 'QRIS'));

/** Total yang belum cair pada akhir `date` (bawaan: saat ini). */
export async function qrisUnsettledAsOf(db: Database | Transaction, date?: string): Promise<number> {
  const past = date && date < businessDate() ? dayRange(date).end : null;
  const [row] = await db.select({ total: sql<string>`coalesce(sum(${driverDeposits.amount}), 0)::bigint` }).from(driverDeposits)
    .where(and(approvedQris, past ? and(lt(driverDeposits.reviewedAt, past), or(isNull(driverDeposits.settledAt), gte(driverDeposits.settledAt, past))) : isNull(driverDeposits.settledAt)));
  return Number(row?.total ?? 0);
}

const settleSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).strict();

export function createQrisService(db: Database) {
  return {
    /** Per tanggal verifikasi (WIB), karena bank mencairkan per hari. */
    async unsettled(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      const rows = await db.select({ id: driverDeposits.id, amount: driverDeposits.amount, reviewedAt: driverDeposits.reviewedAt, number: driverDeposits.depositNumber, driverCode: drivers.driverCode, name: users.displayName }).from(driverDeposits)
        .innerJoin(drivers, eq(drivers.id, driverDeposits.driverId)).innerJoin(users, eq(users.id, drivers.userId))
        .where(and(approvedQris, isNull(driverDeposits.settledAt))).orderBy(asc(driverDeposits.reviewedAt));
      const days = new Map<string, { date: string; count: number; amount: number; ids: string[] }>();
      for (const row of rows) {
        const date = businessDate(row.reviewedAt!);
        const day = days.get(date) ?? { date, count: 0, amount: 0, ids: [] };
        day.count += 1; day.amount += row.amount; day.ids.push(row.id);
        days.set(date, day);
      }
      // Finance mencentang satu per satu (Cak Ed, 27 Des 2026): tidak semua transaksi satu tanggal masuk bersamaan.
      const items = rows.map((row) => ({ id: row.id, deposit_number: row.number, driver_code: row.driverCode, full_name: row.name, amount: row.amount, verified_at: row.reviewedAt }));
      // Satu kali tekan "Sudah Cair" = satu waktu yang sama, jadi dikelompokkan per waktu dan orangnya.
      const history = await db.select({ at: driverDeposits.settledAt, by: users.displayName, count: sql<number>`count(*)::int`, amount: sql<string>`sum(${driverDeposits.amount})::bigint` })
        .from(driverDeposits).leftJoin(users, eq(users.id, driverDeposits.settledBy))
        .where(and(approvedQris, isNotNull(driverDeposits.settledAt))).groupBy(driverDeposits.settledAt, driverDeposits.settledBy, users.displayName)
        .orderBy(desc(driverDeposits.settledAt)).limit(10);
      return { count: rows.length, amount: rows.reduce((sum, row) => sum + row.amount, 0), days: [...days.values()], items, settled: history.map((row) => ({ settled_at: row.at, settled_by: row.by, count: row.count, amount: Number(row.amount) })) };
    },

    async settle(principal: Principal, input: z.infer<typeof settleSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'settlements.adjust', true);
        const settled = await tx.update(driverDeposits).set({ settledAt: new Date(), settledBy: actor.user.id })
          .where(and(inArray(driverDeposits.id, input.ids), approvedQris, isNull(driverDeposits.settledAt))).returning({ id: driverDeposits.id, amount: driverDeposits.amount });
        if (!settled.length) throw new AppError(409, 'QRIS_ALREADY_SETTLED', 'Top-up ini sudah ditandai cair.');
        const amount = settled.reduce((sum, row) => sum + row.amount, 0);
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'finance.deposit.qris_settled', entityType: 'driver_deposit', entityId: settled[0]!.id, after: { count: settled.length, amount, ids: settled.map((row) => row.id) } });
        emit('finance', [keys.staff]);
        return { count: settled.length, amount };
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
export function registerQrisRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate): void {
  const service = createQrisService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/admin/finance/qris-unsettled', async (request) => envelope(request, await service.unsettled(await authenticate(request))));
  app.post('/api/v1/admin/finance/qris-unsettled/settle', async (request) => envelope(request, await service.settle(await authenticate(request), settleSchema.parse(request.body), request.id)));
}
