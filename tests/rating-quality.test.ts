import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, drivers, ratings, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { refreshDriverQuality } from '../src/modules/ratings/quality.js';
import { judgeDuration } from '../src/modules/ratings/duration.js';
import { qualityScore, RATING_CUSTOMER_CAP, RATING_OFFICIAL_MIN, summarize, type RatingRow } from '../src/modules/ratings/quality.js';
import { authHeader, createActor, createArea, createDriver, customerTokenForOrder, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();
const NOW = new Date('2026-11-16T00:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const row = (score: number, raterId: string, days = 1, reasonCode: string | null = null): RatingRow => ({ score, raterId, createdAt: daysAgo(days), reasonCode });

describe('Rating driver yang dihaluskan', () => {
  it('driver baru dengan satu bintang 5 tidak langsung 5,0 dan diberi tanda Baru', () => {
    const summary = summarize([row(5, 'a')], NOW);
    expect(summary).toMatchObject({ count: 1, is_new: true });
    expect(summary.average).toBeGreaterThan(4.5);
    expect(summary.average).toBeLessThan(4.6);
  });

  it('satu bintang 1 tidak menghancurkan driver baru', () => {
    expect(summarize([row(1, 'a')], NOW).average).toBeGreaterThan(4.2);
  });

  it('driver dengan banyak penilaian ditentukan oleh penilaiannya sendiri dan tidak lagi Baru', () => {
    const many = Array.from({ length: RATING_OFFICIAL_MIN * 2 }, (_, index) => row(index % 2 ? 4 : 5, 'c' + index));
    const summary = summarize(many, NOW);
    expect(summary.is_new).toBe(false);
    expect(summary.average).toBeCloseTo(4.5, 1);
    const bad = summarize(Array.from({ length: 90 }, (_, index) => row(2, 'd' + index)), NOW);
    expect(bad.average).toBeLessThan(3.2);
  });

  it('penilaian 90 hari terakhir lebih berat daripada yang lama', () => {
    const recentGood = summarize([...Array.from({ length: 30 }, (_, i) => row(5, 'r' + i, 5)), ...Array.from({ length: 30 }, (_, i) => row(1, 'o' + i, 200))], NOW);
    const recentBad = summarize([...Array.from({ length: 30 }, (_, i) => row(1, 'r' + i, 5)), ...Array.from({ length: 30 }, (_, i) => row(5, 'o' + i, 200))], NOW);
    expect(recentGood.average).toBeGreaterThan(recentBad.average);
  });

  it('satu pelanggan hanya dihitung dari penilaian terbarunya (maksimal 3)', () => {
    const flood = Array.from({ length: 10 }, (_, i) => row(5, 'sama', i + 1));
    expect(summarize(flood, NOW).count).toBe(RATING_CUSTOMER_CAP);
  });

  it('alasan di luar kendali driver tidak ikut dihitung, alasan dari driver tetap', () => {
    const summary = summarize([row(1, 'a', 1, 'MERCHANT_LAMA'), row(1, 'b', 1, 'CUACA'), row(2, 'c', 1, 'DRIVER_KASAR')], NOW);
    expect(summary.count).toBe(1);
  });

  it('skor mutu 0-100: rating 50, ketepatan dan selesai 30, komplain dan tolak order 20', () => {
    const good = qualityScore({ summary: summarize([], NOW), completed: 100, cancelled: 0, lateRatings: 0, rudeRatings: 0, offers: 50, declined: 0 });
    const poor = qualityScore({ summary: summarize(Array.from({ length: 40 }, (_, i) => row(2, 'p' + i, 1, 'DRIVER_LAMBAT')), NOW), completed: 10, cancelled: 10, lateRatings: 40, rudeRatings: 0, offers: 30, declined: 25 });
    expect(good).toBeGreaterThan(90);
    expect(poor).toBeLessThan(good - 20);
    expect(good).toBeLessThanOrEqual(100);
  });
});

describe('Durasi order dan komplain memengaruhi skor mutu', () => {
  it('terlambat hanya bila jauh lebih lambat dari waktu biasa region dan selisihnya cukup besar', () => {
    expect(judgeDuration(30, 25)).toBe('OK');
    expect(judgeDuration(40, 25)).toBe('LATE'); // 1,6x dan selisih 15 menit pas
    expect(judgeDuration(39, 25)).toBe('OK');
    expect(judgeDuration(45, 25)).toBe('LATE');
    expect(judgeDuration(12, 10)).toBe('OK'); // region dekat: 12 menit bukan terlambat meski lebih dari 1,2x
    expect(judgeDuration(20, 10)).toBe('OK'); // 2x tetapi selisih hanya 10 menit
    expect(judgeDuration(3, 30)).toBe('FAST');
    expect(judgeDuration(3, 8)).toBe('OK');
    expect(judgeDuration(500, null)).toBe('UNKNOWN');
  });

  it('komplain driver, order terlambat dan order terlalu cepat menurunkan skor mutu', () => {
    const base = { summary: summarize([], NOW), completed: 50, cancelled: 0, lateRatings: 0, rudeRatings: 0, offers: 20, declined: 0 };
    const clean = qualityScore(base);
    expect(qualityScore({ ...base, complaints: 5 })).toBeLessThan(clean);
    expect(qualityScore({ ...base, lateOrders: 10 })).toBeLessThan(clean);
    expect(qualityScore({ ...base, fastOrders: 10 })).toBeLessThan(clean);
    expect(qualityScore({ ...base, complaints: 500, lateOrders: 500 })).toBeGreaterThanOrEqual(0);
  });
});

describe.skipIf(!databaseUrl)('Penilaian pelanggan: alasan, sembunyikan, dan hitung ulang', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let driver: { userId: string; driverId: string; token: string };
  let ops: { token: string };
  const CHAIN = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'];
  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const create = async (whatsapp: string) => (await call('POST', '/driver/orders', driver.token, withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: whatsapp, pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD',
  }), idem())).json().data as { id: string; portal_url: string };
  const finish = async (orderId: string) => { for (const step of CHAIN) await call('POST', '/driver/orders/' + orderId + '/progress', driver.token, { progress_type: step }); };
  const owners = new Map<string, string>();
  const done = async () => { const order = await create(uniquePhone()); await finish(order.id); const path = '/public/orders/' + order.portal_url.replace('/portal/', '') + '/rating'; owners.set(path, await customerTokenForOrder(resources.db, order.id)); return path; };
  const summary = async () => { const [found] = await resources.db.select().from(drivers).where(eq(drivers.id, driver.driverId)); return found!.ratingSummary as { average: number; count: number; is_new: boolean }; };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    await resources.db.insert(appSettings).values({ key: 'customer_notifications', value: { enabled: true } }).onConflictDoUpdate({ target: appSettings.key, set: { value: { enabled: true } } });
    const areaId = await createArea(resources.db, 'RQL');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3011));
    driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Rating');
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('menyimpan alasan, menolak alasan untuk bintang 4 ke atas dan menolak alasan asing', async () => {
    const high = await done();
    expect((await call('POST', high, owners.get(high)!, { score: 5, reason: 'DRIVER_KASAR' })).statusCode).toBe(422);
    expect((await call('POST', high, owners.get(high)!, { score: 2, reason: 'TIDAK_ADA' })).statusCode).toBe(400);
    const low = await done();
    expect((await call('POST', low, owners.get(low)!, { score: 2, reason: 'MERCHANT_LAMA' })).statusCode).toBe(200);
    const [saved] = await resources.db.select().from(ratings).where(eq(ratings.subjectId, driver.driverId));
    expect(saved!.reasonCode).toBe('MERCHANT_LAMA');
    // Reason outside the driver's control: the 2 stars do not count against the driver.
    expect(await summary()).toMatchObject({ count: 0, is_new: true });
  });

  it('admin menyembunyikan penilaian lalu rating driver dihitung ulang, dan hanya yang berwenang', async () => {
    const path = await done();
    expect((await call('POST', path, owners.get(path)!, { score: 1, reason: 'DRIVER_KASAR' })).statusCode).toBe(200);
    const before = await summary();
    expect(before.count).toBe(1);
    const reviews = (await call('GET', '/admin/ratings/reviews?driver_id=' + driver.driverId, ops.token)).json().data as { id: string; reason_code: string | null; visibility: string }[];
    const target = reviews.find((item) => item.reason_code === 'DRIVER_KASAR')!;
    expect(target.visibility).toBe('VISIBLE');
    const stranger = await createActor(resources.db, 'CUSTOMER', 'Bukan Admin').catch(() => null);
    if (stranger) expect((await call('POST', '/admin/ratings/' + target.id + '/visibility', stranger.token, { visible: false })).statusCode).toBe(403);
    expect((await call('POST', '/admin/ratings/' + target.id + '/visibility', ops.token, { visible: false })).statusCode).toBe(200);
    expect((await summary()).count).toBe(0);
    expect((await call('POST', '/admin/ratings/' + target.id + '/visibility', ops.token, { visible: true })).statusCode).toBe(200);
    expect((await summary()).count).toBe(1);
    expect((await call('GET', '/admin/ratings/flags', ops.token)).statusCode).toBe(200);
  });

  it('komplain untuk driver menurunkan skor mutu, tidak terbukti memulihkannya, komplain untuk admin tidak berpengaruh', async () => {
    const qualityOf = async () => { const [found] = await resources.db.select().from(drivers).where(eq(drivers.id, driver.driverId)); return Number(found!.qualityScore); };
    const order = await create(uniquePhone());
    await finish(order.id);
    const token = order.portal_url.replace('/portal/', '');
    const own = await customerTokenForOrder(resources.db, order.id);
    await call('POST', '/public/orders/' + token + '/support', own, { category: 'LAINNYA', target: 'ADMIN', message: 'Admin lambat membalas pertanyaan saya.' });
    await refreshDriverQuality(resources.db, [driver.driverId]);
    const before = await qualityOf();
    const created = await call('POST', '/public/orders/' + token + '/support', own, { category: 'DRIVER', target: 'DRIVER', message: 'Driver kurang sopan kepada saya.' });
    expect(created.statusCode).toBe(200);
    const id = created.json().data.id as string;
    expect(await qualityOf()).toBeLessThan(before);
    const detail = (await call('GET', '/admin/support-requests/' + id, ops.token)).json().data;
    expect(detail).toMatchObject({ target: 'DRIVER', target_label: 'Driver' });
    expect((await call('POST', '/admin/support-requests/' + id + '/status', ops.token, { status: 'RESOLVED', note: 'Sudah diperiksa, tidak terbukti.', driver_fault: false })).statusCode).toBe(200);
    expect(await qualityOf()).toBe(before);
  });
});
