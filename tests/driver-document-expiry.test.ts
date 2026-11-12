import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, like } from 'drizzle-orm';
import { createDatabase } from '../src/db/client.js';
import { driverDocuments, fileAssets, notificationOutbox } from '../src/db/schema.js';
import { daysUntil, documentTier, findExpiringDocuments, sendDocumentExpiryReminders } from '../src/modules/drivers/document-expiry.js';
import { assessDriver } from '../src/modules/insights/driver-risk.js';
import { businessDate } from '../src/shared/time.js';
import { createActor, createArea, createDriver, prepareDatabase, requireTestDatabase } from './helpers.js';

const databaseUrl = requireTestDatabase();
const shift = (days: number): string => businessDate(new Date(Date.now() + days * 86_400_000));

describe('Document expiry tiers', () => {
  it('counts whole days and picks the tier', () => {
    expect(daysUntil('2026-11-20', '2026-11-12')).toBe(8);
    expect(daysUntil('2026-11-10', '2026-11-12')).toBe(-2);
    expect(documentTier(31)).toBeNull();
    expect(documentTier(30)).toBe('D30');
    expect(documentTier(8)).toBe('D30');
    expect(documentTier(7)).toBe('D7');
    expect(documentTier(0)).toBe('D7');
    expect(documentTier(-1)).toBe('EXPIRED');
  });

  it('labels the risk board for expired and expiring documents', () => {
    const calm = { balance: 500_000, training: false, cancelled: 0, ratingCount: 0, ratingAverage: 0, lowScores: 0, penalties: 0, onBidDays: 0, checkInDays: 0, daysSinceOnline: 1, daysSinceJoined: 100, offBid: false, complaints: 0 };
    expect(assessDriver(calm).flags).toEqual([]);
    const expired = assessDriver({ ...calm, documents: [{ type: 'SIM', daysLeft: -3 }] });
    expect(expired.flags).toEqual([{ code: 'DOC_EXPIRED', label: 'SIM sudah kedaluwarsa', points: 3 }]);
    expect(assessDriver({ ...calm, documents: [{ type: 'STNK', daysLeft: 20 }] }).level).toBe('LOW');
    expect(assessDriver({ ...calm, documents: [{ type: 'STNK', daysLeft: 5 }] }).level).toBe('MEDIUM');
    expect(assessDriver({ ...calm, documents: [{ type: 'STNK', daysLeft: 5 }, { type: 'SIM', daysLeft: -1 }] }).level).toBe('HIGH');
  });
});

describe.skipIf(!databaseUrl)('SIM/STNK reminders', () => {
  const resources = createDatabase(databaseUrl!);
  let soon: { userId: string; driverId: string };
  let fine: { driverId: string };
  let resigned: { driverId: string };
  let ops: { userId: string };
  const addDoc = async (driverId: string, docType: 'SIM' | 'STNK', expiresOn: string) => {
    const [asset] = await resources.db.insert(fileAssets).values({ objectKey: 'test/' + randomUUID(), mimeType: 'image/jpeg', sizeBytes: 10, checksum: 'x', ownerType: 'DRIVER', ownerId: driverId }).returning();
    await resources.db.insert(driverDocuments).values({ driverId, docType, fileAssetId: asset!.id, expiresOn });
  };
  const rows = (key: string) => resources.db.select().from(notificationOutbox).where(like(notificationOutbox.dedupeKey, key + '%'));

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    const areaId = await createArea(resources.db, 'DOC');
    soon = await createDriver(resources.db, areaId, { status: 'ACTIVE' });
    fine = await createDriver(resources.db, areaId, { status: 'ACTIVE' });
    resigned = await createDriver(resources.db, areaId, { status: 'INACTIVE' });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Dokumen');
    await addDoc(soon.driverId, 'SIM', shift(5));
    await addDoc(soon.driverId, 'STNK', shift(25));
    await addDoc(fine.driverId, 'SIM', shift(90));
    await addDoc(resigned.driverId, 'SIM', shift(-10));
  });
  afterAll(async () => { await resources.client.end(); });

  it('only lists working drivers with a document due within 30 days', async () => {
    const list = await findExpiringDocuments(resources.db);
    const mine = list.filter((item) => [soon.driverId, fine.driverId, resigned.driverId].includes(item.driverId));
    expect(mine.map((item) => [item.docType, item.tier]).sort()).toEqual([['SIM', 'D7'], ['STNK', 'D30']]);
  });

  it('reminds the driver once per document and tier, and tells the admins about urgent ones', async () => {
    const first = await sendDocumentExpiryReminders(resources.db);
    expect(first.reminded).toBeGreaterThanOrEqual(2);
    const simKey = 'doc-expiry:' + soon.driverId + ':SIM:' + shift(5) + ':D7';
    const [message] = await rows(simKey);
    expect(message?.body).toContain('SIM');
    expect(message?.body).toContain('akan berakhir dalam 5 hari');
    expect(await rows('doc-expiry:' + soon.driverId + ':STNK:' + shift(25) + ':D30')).toHaveLength(1);
    expect(await rows('doc-expiry:' + fine.driverId)).toHaveLength(0);
    expect(await rows('doc-expiry:' + resigned.driverId)).toHaveLength(0);
    const adminRows = await resources.db.select().from(notificationOutbox).where(and(like(notificationOutbox.dedupeKey, 'doc-expiry-admin:%:' + ops.userId)));
    expect(adminRows.length).toBeGreaterThan(0);
    expect(adminRows[0]?.body).toContain('SIM');

    const again = await sendDocumentExpiryReminders(resources.db);
    expect(again.reminded).toBe(0);
    expect(await rows(simKey)).toHaveLength(1);
  });

  it('starts a new cycle when the document is renewed', async () => {
    await resources.db.update(driverDocuments).set({ expiresOn: shift(300) }).where(and(eq(driverDocuments.driverId, soon.driverId), eq(driverDocuments.docType, 'SIM')));
    const list = await findExpiringDocuments(resources.db);
    expect(list.filter((item) => item.driverId === soon.driverId).map((item) => item.docType)).toEqual(['STNK']);
  });
});
