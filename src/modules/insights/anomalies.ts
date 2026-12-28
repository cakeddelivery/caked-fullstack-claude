import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { driverDeposits, drivers, fileAssets, orders, users } from '../../db/schema.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

/**
 * Peringatan anomali (kecurangan dasar), Cak Ed 12 Nov 2026: aturan sederhana atas data yang sudah ada, tanpa AI. Hanya memberi peringatan
 * ke admin; tidak pernah memblokir, mengubah saldo, atau menghukum siapa pun. Batasnya bisa diubah di sini setelah dilihat di lapangan.
 */
export const ANOMALY = {
  /** Bukti top-up dengan isi file persis sama dipakai ≥ 2 kali (90 hari). */
  duplicateProofWindowDays: 90,
  /** Order selesai kurang dari ini setelah dibuat dianggap terlalu cepat (14 hari). */
  fastCompleteMinutes: 3, fastCompleteWindowDays: 14, fastCompleteWarn: 3,
  /** Satu driver menyelesaikan ≥ ini order ke nomor WhatsApp pelanggan yang sama dalam 7 hari. */
  repeatCustomerOrders: 5, repeatCustomerWindowDays: 7,
} as const;

export type AnomalyType = 'DUPLICATE_PROOF' | 'FAST_COMPLETE' | 'REPEAT_CUSTOMER';
export type Anomaly = {
  type: AnomalyType; severity: 'HIGH' | 'MEDIUM'; driver_id: string; driver_code: string; driver_name: string; title: string; detail: string; count: number; last_at: Date;
  /** Nomor deposit atau kode order yang terkait, agar admin bisa mencarinya. */
  refs: string[];
};

const DAY = 86_400_000;
const DEPOSIT_STATUS: Record<string, string> = { PENDING_REVIEW: 'Menunggu Verifikasi', APPROVED: 'Disetujui', REJECTED: 'Ditolak' };
const maskPhone = (value: string): string => (value.length > 6 ? value.slice(0, 4) + '****' + value.slice(-3) : value);

export function createAnomalyService(db: Database) {
  return {
    async list(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'drivers.read.all');
      const now = new Date();
      const since = (days: number) => new Date(now.getTime() - days * DAY);
      const person = { id: drivers.id, code: drivers.driverCode, name: users.displayName };

      const [proofs, fast, repeats] = await Promise.all([
        // Bukti top-up yang isi filenya sama persis: dikelompokkan lewat checksum file.
        db.select({ checksum: fileAssets.checksum, depositNumber: driverDeposits.depositNumber, driverId: driverDeposits.driverId, amount: driverDeposits.amount, status: driverDeposits.status, at: driverDeposits.submittedAt })
          .from(driverDeposits).innerJoin(fileAssets, eq(fileAssets.id, driverDeposits.proofAssetId))
          .where(and(gte(driverDeposits.submittedAt, since(ANOMALY.duplicateProofWindowDays)), sql`${fileAssets.checksum} in (
            select fa.checksum from driver_deposits dd join file_assets fa on fa.id = dd.proof_asset_id
            where dd.submitted_at >= ${since(ANOMALY.duplicateProofWindowDays).toISOString()}::timestamptz group by fa.checksum having count(*) > 1)`))
          .orderBy(driverDeposits.submittedAt),
        // Order yang diselesaikan driver beberapa menit setelah dibuat (bukan hasil penutupan otomatis 23:59).
        db.select({ driverId: orders.assignedDriverId, code: orders.orderCode, at: orders.completedAt })
          .from(orders).where(and(eq(orders.status, 'COMPLETED'), isNotNull(orders.assignedDriverId), isNull(orders.autoCompletedAt), gte(orders.completedAt, since(ANOMALY.fastCompleteWindowDays)),
            sql`${orders.completedAt} - ${orders.createdAt} < make_interval(mins => ${ANOMALY.fastCompleteMinutes})`))
          .orderBy(desc(orders.completedAt)),
        // Satu driver, satu nomor pelanggan, banyak order dalam seminggu.
        db.select({ driverId: orders.assignedDriverId, whatsapp: orders.customerWhatsappSnapshot, total: sql<number>`count(*)::int`, last: sql<Date>`max(${orders.completedAt})`, codes: sql<string[]>`array_agg(${orders.orderCode} order by ${orders.completedAt} desc)` })
          .from(orders).where(and(eq(orders.status, 'COMPLETED'), isNotNull(orders.assignedDriverId), gte(orders.completedAt, since(ANOMALY.repeatCustomerWindowDays))))
          .groupBy(orders.assignedDriverId, orders.customerWhatsappSnapshot).having(sql`count(*) >= ${ANOMALY.repeatCustomerOrders}`),
      ]);

      const ids = [...new Set([...proofs.map((row) => row.driverId), ...fast.map((row) => row.driverId!), ...repeats.map((row) => row.driverId!)])];
      const people = ids.length ? await db.select(person).from(drivers).innerJoin(users, eq(users.id, drivers.userId)).where(inArray(drivers.id, ids)) : [];
      const who = new Map(people.map((row) => [row.id, row]));
      const items: Anomaly[] = [];
      const rupiah = (value: number) => 'Rp' + value.toLocaleString('id-ID');
      const base = (driverId: string) => ({ driver_id: driverId, driver_code: who.get(driverId)?.code ?? '-', driver_name: who.get(driverId)?.name ?? '-' });

      // Satu peringatan per kelompok bukti yang sama (bisa lintas driver).
      const groups = new Map<string, typeof proofs>();
      for (const row of proofs) groups.set(row.checksum, [...(groups.get(row.checksum) ?? []), row]);
      for (const group of groups.values()) {
        const drivers_ = [...new Set(group.map((row) => row.driverId))];
        const first = group[0]!;
        const last = group.at(-1)!;
        items.push({
          type: 'DUPLICATE_PROOF', severity: 'HIGH', ...base(last.driverId),
          title: 'Bukti top-up dipakai ' + group.length + ' kali',
          detail: group.map((row) => row.depositNumber + ' (' + (who.get(row.driverId)?.code ?? '-') + ', ' + rupiah(row.amount) + ', ' + (DEPOSIT_STATUS[row.status] ?? row.status) + ')').join(' · ') + (drivers_.length > 1 ? ' — Beda Driver, Periksa Dengan Teliti.' : ' — Driver Yang Sama.'),
          count: group.length, last_at: last.at ?? first.at, refs: group.map((row) => row.depositNumber),
        });
      }

      const fastBy = new Map<string, typeof fast>();
      for (const row of fast) fastBy.set(row.driverId!, [...(fastBy.get(row.driverId!) ?? []), row]);
      for (const [driverId, rows] of fastBy) {
        if (rows.length < ANOMALY.fastCompleteWarn) continue;
        items.push({
          type: 'FAST_COMPLETE', severity: rows.length >= ANOMALY.fastCompleteWarn * 2 ? 'HIGH' : 'MEDIUM', ...base(driverId),
          title: rows.length + ' order selesai kurang dari ' + ANOMALY.fastCompleteMinutes + ' menit',
          detail: 'Dalam ' + ANOMALY.fastCompleteWindowDays + ' hari terakhir. Contoh: ' + rows.slice(0, 5).map((row) => row.code).join(', ') + '.',
          count: rows.length, last_at: rows[0]!.at!, refs: rows.slice(0, 10).map((row) => row.code),
        });
      }

      for (const row of repeats) {
        items.push({
          type: 'REPEAT_CUSTOMER', severity: row.total >= ANOMALY.repeatCustomerOrders * 2 ? 'HIGH' : 'MEDIUM', ...base(row.driverId!),
          title: row.total + ' order ke pelanggan yang sama',
          detail: 'Nomor ' + maskPhone(row.whatsapp) + ' dalam ' + ANOMALY.repeatCustomerWindowDays + ' hari terakhir. Contoh: ' + row.codes.slice(0, 5).join(', ') + '.',
          count: row.total, last_at: new Date(row.last), refs: row.codes.slice(0, 10),
        });
      }

      items.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'HIGH' ? -1 : 1) || b.last_at.getTime() - a.last_at.getTime());
      const totals = { DUPLICATE_PROOF: 0, FAST_COMPLETE: 0, REPEAT_CUSTOMER: 0 } satisfies Record<AnomalyType, number>;
      for (const item of items) totals[item.type] += 1;
      return { generated_at: now, thresholds: ANOMALY, totals, items };
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerAnomalyRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const service = createAnomalyService(db);
  app.get('/api/v1/admin/anomalies', async (request) => ({ data: await service.list(await authenticate(request)), meta: { request_id: request.id } }));
}
