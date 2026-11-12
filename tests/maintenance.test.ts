import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createDatabase } from '../src/db/client.js';
import { auditLogs, driverBalanceEntries, drivers, idempotencyRecords, notificationOutbox, otpChallenges } from '../src/db/schema.js';
import { balanceAuditMessage, findBalanceMismatches } from '../src/modules/maintenance/balance-audit.js';
import { purgeOldData } from '../src/modules/maintenance/retention.js';
import { postEntry } from '../src/modules/finance/ledger.js';
import { createDriver, prepareDatabase, requireTestDatabase } from './helpers.js';

describe('balance audit message', () => {
  it('lists mismatches in plain Indonesian and caps the list', () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ kind: 'DRIVER_SUM' as const, id: String(i), label: 'DRV-' + i, stored: 1000, expected: 2000 }));
    const text = balanceAuditMessage(items);
    expect(text).toContain('DRV-0');
    expect(text).not.toContain('DRV-11');
    expect(text).toContain('dan 2 lainnya');
  });
});

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('nightly maintenance', () => {
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let areaId: string;
  beforeAll(async () => { ({ areaId } = await prepareDatabase(db)); });
  afterAll(async () => { await resources.client.end(); });

  it('finds a driver whose saldo drifted from the ledger, and ignores consistent ones', async () => {
    const good = await createDriver(db, areaId, { balanceAmount: 0 });
    await db.transaction((tx) => postEntry(tx, { driverId: good.driverId, type: 'DEPOSIT', amount: 50_000, businessDate: '2026-11-08', description: 'tes' }));
    const bad = await createDriver(db, areaId, { balanceAmount: 0 });
    await db.transaction((tx) => postEntry(tx, { driverId: bad.driverId, type: 'DEPOSIT', amount: 50_000, businessDate: '2026-11-08', description: 'tes' }));
    await db.update(drivers).set({ balanceAmount: 49_000 }).where(eq(drivers.id, bad.driverId));
    const found = await findBalanceMismatches(db);
    expect(found.some((item) => item.id === bad.driverId && item.stored === 49_000 && item.expected === 50_000)).toBe(true);
    expect(found.some((item) => item.id === good.driverId)).toBe(false);
    await db.update(drivers).set({ balanceAmount: 50_000 }).where(eq(drivers.id, bad.driverId));
    expect((await findBalanceMismatches(db)).some((item) => item.id === bad.driverId)).toBe(false);
    void driverBalanceEntries;
  });

  it('does not flag a driver whose same-transaction entries share one timestamp (daily close)', async () => {
    const driver = await createDriver(db, areaId, { balanceAmount: 0 });
    const stamp = new Date();
    const rows = [{ amount: -3000, after: -3000 }, { amount: -7000, after: -10_000 }];
    await db.insert(driverBalanceEntries).values(rows.map((row, i) => ({ driverId: driver.driverId, entryType: 'ADJUSTMENT', amount: row.amount, balanceAfter: row.after, businessDate: '2026-11-08', description: 'tie ' + i, createdAt: stamp })));
    await db.update(drivers).set({ balanceAmount: -10_000 }).where(eq(drivers.id, driver.driverId));
    expect((await findBalanceMismatches(db)).some((item) => item.id === driver.driverId)).toBe(false);
    await db.update(drivers).set({ balanceAmount: -9_000 }).where(eq(drivers.id, driver.driverId));
    expect((await findBalanceMismatches(db)).some((item) => item.id === driver.driverId)).toBe(true);
  });

  it('purges only old, finished housekeeping rows', async () => {
    const old = new Date(Date.now() - 200 * 24 * 60 * 60_000);
    const fresh = new Date();
    const oldOtp = randomUUID(); const freshOtp = randomUUID();
    await db.insert(otpChallenges).values([
      { id: oldOtp, whatsappNumber: '+62800000001', purpose: 'LOGIN', codeHash: 'x', expiresAt: old },
      { id: freshOtp, whatsappNumber: '+62800000002', purpose: 'LOGIN', codeHash: 'x', expiresAt: new Date(fresh.getTime() + 60_000) },
    ]);
    const oldKey = 'purge-old-' + randomUUID(); const freshKey = 'purge-new-' + randomUUID();
    await db.insert(idempotencyRecords).values([
      { actorKey: 'a', path: '/p', idempotencyKey: oldKey, fingerprint: 'f', status: 'COMPLETED', responseStatus: 200, createdAt: old },
      { actorKey: 'a', path: '/p', idempotencyKey: freshKey, fingerprint: 'f', status: 'COMPLETED', responseStatus: 200, createdAt: fresh },
    ]);
    const pendingOld = randomUUID();
    await db.insert(notificationOutbox).values([
      { kind: 'T', recipient: '+62800000003', body: '', dedupeKey: 'purge-sent-' + randomUUID(), status: 'SENT', expiresAt: old, createdAt: old },
      { kind: 'T', recipient: '+62800000004', body: 'x', dedupeKey: pendingOld, status: 'PENDING', expiresAt: new Date(fresh.getTime() + 60_000), createdAt: old },
    ]);
    const ancient = new Date(Date.now() - 400 * 24 * 60 * 60_000);
    const recent = new Date(Date.now() - 300 * 24 * 60 * 60_000);
    const auditBase = { actorType: 'SYSTEM', source: 'system', action: 'test.retention', entityType: 'test', correlationId: 'retention' };
    const [ancientAudit] = await db.insert(auditLogs).values({ ...auditBase, occurredAt: ancient }).returning({ id: auditLogs.id });
    const [recentAudit] = await db.insert(auditLogs).values({ ...auditBase, occurredAt: recent }).returning({ id: auditLogs.id });
    const result = await purgeOldData(db);
    expect(result.audit_logs).toBeGreaterThanOrEqual(1);
    expect(await db.select().from(auditLogs).where(eq(auditLogs.id, ancientAudit!.id))).toHaveLength(0);
    expect(await db.select().from(auditLogs).where(eq(auditLogs.id, recentAudit!.id))).toHaveLength(1);
    expect(result.otp_challenges).toBeGreaterThanOrEqual(1);
    expect(result.idempotency_records).toBeGreaterThanOrEqual(1);
    expect(result.notification_outbox_sent).toBeGreaterThanOrEqual(1);
    expect(await db.select().from(otpChallenges).where(eq(otpChallenges.id, oldOtp))).toHaveLength(0);
    expect(await db.select().from(otpChallenges).where(eq(otpChallenges.id, freshOtp))).toHaveLength(1);
    expect(await db.select().from(idempotencyRecords).where(eq(idempotencyRecords.idempotencyKey, freshKey))).toHaveLength(1);
    expect(await db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, pendingOld))).toHaveLength(1);
  });
});
