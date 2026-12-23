import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, desc, eq, gte } from 'drizzle-orm';
import type { RainPhotoCheck } from '../src/adapters/rain-photo-assessor.js';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { areas, driverLocations, driverProgressSnapshots, notificationOutbox, orderEvents, regionBoundaries, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import type { Geometry } from '../src/modules/regionmap/geo.js';
import type { RainReading } from '../src/modules/weather/rain-satellite.js';
import { authHeader, createActor, createArea, createDriver, fakeSatellite, idem, prepareDatabase, requireTestDatabase, sky, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

type Identified = { available: boolean; level: string | null; raining: boolean; mm_per_hour: number | null; nearest_km: number | null; observed_at: string | null; basis: string | null; region_name: string | null; at: string };
type Change = { by: string; automatic: boolean; rain: boolean; photo_file_id: string | null; taken_at: string | null; latitude: number | null; longitude: number | null; accuracy_m: number | null; weather: Identified | null; photo_check: RainPhotoCheck | null };
type Detail = { status: string; additional_charge: number; events: { event_type: string }[]; charge_flags: { rain: boolean }; rain_identified: Identified | null; rain_changes: Change[] };

/** Tumenggungan (pickup) and Babat (destination) are 27 km apart, so rain at one of them says nothing about the other. */
const PICKUP = { latitude: -7.12, longitude: 112.41 };
const DESTINATION = { latitude: -7.1, longitude: 112.165 };
const square = ({ latitude, longitude }: { latitude: number; longitude: number }): Geometry => ({ type: 'Polygon', coordinates: [[[longitude - 0.01, latitude - 0.01], [longitude + 0.01, latitude - 0.01], [longitude + 0.01, latitude + 0.01], [longitude - 0.01, latitude + 0.01], [longitude - 0.01, latitude - 0.01]]] });
const near = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => Math.abs(a.latitude - b.latitude) < 0.02 && Math.abs(a.longitude - b.longitude) < 0.02;

describe.skipIf(!databaseUrl)('Charge hujan dari satelit (Cak Ed, 22 Des 2026: "padahal hujan tapi charge hujan tidak aktif")', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-hujan-'));
  const resources = createDatabase(databaseUrl!);
  const satellite = fakeSatellite();
  const seesRain: RainPhotoCheck = { verdict: 'HUJAN', reason: 'Jalan basah dan ada butiran hujan.' };
  const assess = vi.fn(async (_photo: string): Promise<RainPhotoCheck> => seesRain);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { userId: string; token: string };
  const pickupName = 'Hujan Asal Satelit';
  const destinationName = 'Hujan Tujuan Satelit';
  /** Has a price but no border in Peta Region. */
  const unmappedName = 'Hujan Tanpa Peta';

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const newDriver = () => createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
  const create = async (token: string, over: Record<string, unknown> = {}) => {
    const response = await call('POST', '/driver/orders', token, withDriverParties({
      service_code: 'ED_SEND', customer_name: 'Bu Hujan', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Payung, Jl. Lamongrejo 12', region_name: pickupName },
      destination: { address: 'Perumahan Teduh Blok C7', region_name: destinationName }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD', item_description: 'Kue 2 dus', ...over,
    }), idem());
    expect(response.statusCode, response.body).toBe(201);
    return response.json().data as { id: string; additional_charge: number; portal_url: string };
  };
  const press = async (token: string, orderId: string, step: string, extra: Record<string, unknown> = {}) => {
    const response = await call('POST', '/driver/orders/' + orderId + '/progress', token, { progress_type: step, ...extra });
    expect(response.statusCode, response.body).toBe(200);
  };
  const pickedUp = async (token: string, orderId: string) => { for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP']) await press(token, orderId, step); };
  const detail = async (token: string, orderId: string) => (await call('GET', '/driver/orders/' + orderId, token)).json().data as Detail;
  const adminDetail = async (orderId: string) => (await call('GET', '/admin/orders/' + orderId, ops.token)).json().data as Detail;
  const check = (token: string, orderId: string, body: unknown = {}) => call('POST', '/driver/orders/' + orderId + '/rain-check', token, body);
  const ping = async (driverId: string, place: { latitude: number; longitude: number }, minutesAgo = 0) => {
    const values = { latitude: place.latitude.toFixed(6), longitude: place.longitude.toFixed(6), recordedAt: new Date(Date.now() - minutesAgo * 60_000) };
    await resources.db.insert(driverLocations).values({ driverId, ...values }).onConflictDoUpdate({ target: driverLocations.driverId, set: values });
  };

  const startedAt = new Date();
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'ZHJ');
    for (const [name, place] of [[pickupName, PICKUP], [destinationName, DESTINATION]] as const) {
      await resources.db.insert(setupCharges).values({ areaId, regionName: name, regionKey: regionKey(name), tariffType: 'LAMKOT', amount: 10000 });
      await resources.db.insert(regionBoundaries).values({ areaId, regionKey: regionKey(name), regionName: name, geometry: square(place), minLng: place.longitude - 0.01, minLat: place.latitude - 0.01, maxLng: place.longitude + 0.01, maxLat: place.latitude + 0.01, status: 'ACTIVE', source: 'MANUAL', matchType: 'MANUAL', confidence: 100 });
    }
    await resources.db.insert(setupCharges).values({ areaId, regionName: unmappedName, regionKey: regionKey(unmappedName), tariffType: 'LAMKOT', amount: 10000 });
    // Order Manual is priced in the first area by code, which in the shared test database can be another one.
    for (const area of await resources.db.select({ id: areas.id }).from(areas)) await resources.db.insert(setupCharges).values({ areaId: area.id, regionName: destinationName, regionKey: regionKey(destinationName), tariffType: 'LAMKOT', amount: 10000 }).onConflictDoNothing();
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3098), { rainSatellite: satellite, rainPhotoAssessor: { enabled: true, assess } });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Hujan');
  });
  beforeEach(() => {
    satellite.calls.length = 0;
    satellite.now = () => sky('NONE');
    satellite.past = () => sky(null);
    assess.mockReset();
    assess.mockImplementation(async () => seesRain);
  });
  afterAll(async () => {
    await app?.close();
    // Other tests share this database: a region left on the map around Lamongan, or a queue of unsent WhatsApp messages, changes their outcome.
    await resources.db.delete(regionBoundaries).where(eq(regionBoundaries.areaId, areaId));
    await resources.db.delete(notificationOutbox).where(gte(notificationOutbox.createdAt, startedAt));
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  describe('identifikasi saat order diproses', () => {
    it('PROSES ORDER tidak menunggu satelit; hasilnya menyusul di detail order dan tidak masuk riwayat', async () => {
      const driver = await newDriver();
      await ping(driver.driverId, PICKUP);
      let answer: (reading: RainReading) => void = () => undefined;
      satellite.now = () => new Promise<RainReading>((resolve) => { answer = resolve; });
      // The satellite has not answered yet: were the order to wait for it, this line would never finish.
      const made = await create(driver.token);
      expect((await detail(driver.token, made.id)).rain_identified).toBeNull();
      await vi.waitFor(() => expect(satellite.calls).toHaveLength(1));
      answer(sky('HERE', '2026-12-22T07:20:00Z'));
      await vi.waitFor(async () => expect((await detail(driver.token, made.id)).rain_identified).toMatchObject({ available: true, level: 'HERE', raining: true, mm_per_hour: 3.2, nearest_km: 1.4, observed_at: '2026-12-22T07:20:00.000Z', basis: 'LAST_PING' }));
      for (const view of [await detail(driver.token, made.id), await adminDetail(made.id)]) expect(view.events.filter((event) => event.event_type.startsWith('order.rain'))).toEqual([]);
    });

    it('tanpa GPS driver, cuaca dibaca di region asal order', async () => {
      const driver = await newDriver();
      satellite.now = (latitude, longitude) => sky(near({ latitude, longitude }, PICKUP) ? 'HERE' : 'NONE');
      const made = await create(driver.token);
      await vi.waitFor(async () => expect((await detail(driver.token, made.id)).rain_identified).toMatchObject({ available: true, raining: true, basis: 'PICKUP_REGION', region_name: pickupName }));
    });

    it('order dari Admin dibaca saat driver mulai jalan, sekali saja', async () => {
      const driver = await newDriver();
      const made = await call('POST', '/admin/orders', ops.token, { service_code: 'ED_FOOD', customer_name: 'Pelanggan Admin', customer_whatsapp: uniquePhone(), pickup: { address: 'Jl. Asal No. 1', region_name: pickupName }, destination: { address: 'Jl. Tujuan No. 2', region_name: destinationName }, payment_method: 'CASH_COD', driver_id: driver.driverId }, idem());
      expect(made.statusCode, made.body).toBe(201);
      const id = made.json().data.id as string;
      expect((await adminDetail(id)).rain_identified).toBeNull();
      satellite.now = () => sky('NEAR');
      await press(driver.token, id, 'GOING_TO_PICKUP', PICKUP);
      await vi.waitFor(async () => expect((await adminDetail(id)).rain_identified).toMatchObject({ available: true, level: 'NEAR', raining: false, nearest_km: 8.3, basis: 'PHONE' }));
      const rows = () => resources.db.select().from(orderEvents).where(and(eq(orderEvents.orderId, id), eq(orderEvents.eventType, 'order.rain_identified')));
      await press(driver.token, id, 'ARRIVED_PICKUP', PICKUP);
      expect(await rows()).toHaveLength(1);
    });

    it('satelit yang tidak menjawab saat PROSES ORDER ditanya lagi saat driver mulai jalan', async () => {
      const driver = await newDriver();
      await ping(driver.driverId, PICKUP);
      satellite.now = () => sky(null);
      const made = await create(driver.token);
      await vi.waitFor(async () => expect((await detail(driver.token, made.id)).rain_identified).toMatchObject({ available: false }));
      satellite.now = () => sky('HERE');
      await press(driver.token, made.id, 'GOING_TO_PICKUP', PICKUP);
      await vi.waitFor(async () => expect((await detail(driver.token, made.id)).rain_identified).toMatchObject({ available: true, raining: true, basis: 'PHONE' }));
    });

    it('rain:true yang dikirim langsung saat driver membuat order diabaikan: charge hujan lewat satelit atau foto', async () => {
      const driver = await newDriver();
      const plain = await create(driver.token);
      const forced = await create(driver.token, { rain: true });
      expect(forced.additional_charge).toBe(plain.additional_charge);
      expect((await detail(driver.token, forced.id)).charge_flags.rain).toBe(false);
    });
  });

  describe('cek cuaca oleh driver', () => {
    it('driver yang sedang jalan tidak lagi ditolak "posisi tidak cocok": titik HP dipakai selama masih masuk akal', async () => {
      const driver = await newDriver();
      const made = await create(driver.token);
      // The last GPS ping is 9 minutes old and 6 km back: normal on the road, and refused before with POSITION_MISMATCH.
      await ping(driver.driverId, { latitude: PICKUP.latitude + 0.054, longitude: PICKUP.longitude }, 9);
      satellite.calls.length = 0;
      satellite.now = (latitude, longitude) => sky(near({ latitude, longitude }, PICKUP) ? 'HERE' : 'NONE');
      const answer = await check(driver.token, made.id, PICKUP);
      expect(answer.statusCode, answer.body).toBe(200);
      expect(answer.json().data).toMatchObject({ available: true, raining: true, level: 'HERE', basis: 'PHONE', step: null, applied: false });
    });

    it('titik HP yang tidak masuk akal tidak dipakai (N11): cuaca dibaca di GPS terakhir', async () => {
      const driver = await newDriver();
      const made = await create(driver.token);
      await ping(driver.driverId, PICKUP);
      const elsewhere = { latitude: -7.3, longitude: 112.9 };
      satellite.now = (latitude, longitude) => sky(near({ latitude, longitude }, elsewhere) ? 'HERE' : 'NONE');
      const answer = await check(driver.token, made.id, elsewhere);
      expect(answer.statusCode, answer.body).toBe(200);
      expect(answer.json().data).toMatchObject({ available: true, raining: false, level: 'NONE', basis: 'LAST_PING' });
    });

    it('hujan yang turun lebih awal di perjalanan order ini ikut terbaca', async () => {
      const driver = await newDriver();
      await ping(driver.driverId, PICKUP);
      const made = await create(driver.token);
      for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP']) await press(driver.token, made.id, step, PICKUP);
      const [arrived] = await resources.db.select().from(driverProgressSnapshots).where(and(eq(driverProgressSnapshots.orderId, made.id), eq(driverProgressSnapshots.progressType, 'ARRIVED_PICKUP')));
      const at = new Date(Date.now() - 45 * 60_000);
      await resources.db.update(driverProgressSnapshots).set({ recordedAt: at }).where(eq(driverProgressSnapshots.id, arrived!.id));
      satellite.past = (_latitude, _longitude, moment) => sky(moment.getTime() === at.getTime() ? 'HERE' : null, at);
      const found = (await check(driver.token, made.id, PICKUP)).json().data;
      expect(found).toMatchObject({ available: true, raining: true, level: 'HERE', step: 'ARRIVED_PICKUP', step_at: at.toISOString() });
      // That is enough for the one-tap charge as well.
      expect((await check(driver.token, made.id, { ...PICKUP, apply: true })).json().data).toMatchObject({ applied: true });
      const after = await adminDetail(made.id);
      expect(after.charge_flags.rain).toBe(true);
      expect(after.rain_changes[0]).toMatchObject({ by: 'DRIVER', automatic: true, rain: true, weather: { level: 'HERE', raining: true } });
    });

    it('hujan yang sudah ditampilkan ke driver tetap berlaku walau citra berikutnya sudah kering', async () => {
      const driver = await newDriver();
      await ping(driver.driverId, PICKUP);
      const made = await create(driver.token);
      await pickedUp(driver.token, made.id);
      satellite.now = () => sky('HERE', '2026-12-22T07:20:00Z');
      expect((await check(driver.token, made.id, PICKUP)).json().data).toMatchObject({ raining: true });
      satellite.now = () => sky('NONE', '2026-12-22T07:30:00Z');
      expect((await check(driver.token, made.id, { ...PICKUP, apply: true })).json().data).toMatchObject({ applied: true, level: 'HERE', observed_at: '2026-12-22T07:20:00.000Z' });
    });

    it('sebelum pesanan diambil hasil cek tampil sebagai info; mengaktifkannya tetap setelah pesanan diambil', async () => {
      const driver = await newDriver();
      await ping(driver.driverId, PICKUP);
      satellite.now = () => sky('HERE');
      const made = await create(driver.token);
      expect((await check(driver.token, made.id, PICKUP)).json().data).toMatchObject({ raining: true, applied: false });
      expect((await check(driver.token, made.id, { ...PICKUP, apply: true })).json().error.code).toBe('ORDER_INVALID_STATE');
    });

    it('hujan di sekitar atau tanpa data tidak menyalakan charge tanpa foto', async () => {
      const driver = await newDriver();
      await ping(driver.driverId, PICKUP);
      const made = await create(driver.token);
      await pickedUp(driver.token, made.id);
      satellite.now = () => sky('NEAR');
      expect((await check(driver.token, made.id, PICKUP)).json().data).toMatchObject({ available: true, level: 'NEAR', raining: false, nearest_km: 8.3 });
      expect((await check(driver.token, made.id, { ...PICKUP, apply: true })).json().error.code).toBe('NOT_RAINING');
      satellite.now = () => sky(null);
      expect((await check(driver.token, made.id, PICKUP)).json().data).toMatchObject({ available: false, reason: 'NO_DATA', raining: false });
      expect((await check(driver.token, made.id, { ...PICKUP, apply: true })).json().error.code).toBe('RAIN_DATA_UNAVAILABLE');
      expect((await detail(driver.token, made.id)).charge_flags.rain).toBe(false);
    });

    it('tanpa titik HP dan tanpa GPS server, region order yang dipakai; tanpa keduanya disebut apa adanya', async () => {
      const driver = await newDriver();
      const made = await create(driver.token);
      satellite.now = () => sky('HERE');
      expect((await check(driver.token, made.id)).json().data).toMatchObject({ available: true, raining: true, basis: 'PICKUP_REGION', region_name: pickupName });
      const unmapped = await create(driver.token, { pickup: { address: 'Toko Jauh, Jl. Buntu 1', region_name: unmappedName }, destination: { address: 'Rumah Jauh, Jl. Buntu 2', region_name: unmappedName } });
      expect((await check(driver.token, unmapped.id)).json().data).toMatchObject({ available: false, reason: 'NO_GPS' });
    });
  });

  describe('foto validasi hujan', () => {
    const evidence = { taken_at: new Date(Date.now() - 60_000).toISOString(), ...PICKUP, accuracy_m: 12 };
    const switchTo = (token: string, orderId: string, rain: boolean, photo: string, info: unknown = evidence) => call('POST', '/driver/orders/' + orderId + '/pickup-details', token, { rain, rain_photo: photo, ...(info ? { rain_photo_info: info } : {}) });
    const ready = async () => {
      const driver = await newDriver();
      await ping(driver.driverId, PICKUP);
      const made = await create(driver.token);
      await pickedUp(driver.token, made.id);
      return { driver, made };
    };
    const notice = async (orderId: string) => (await resources.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.entityId, orderId), eq(notificationOutbox.kind, 'ADMIN_RAIN_ANOMALY'))).orderBy(desc(notificationOutbox.createdAt)))[0]?.body ?? '';

    it('foto disimpan bersama jam, titik GPS, data satelit, dan hasil cek foto; admin dikabari dengan isi yang sama', async () => {
      const { driver, made } = await ready();
      satellite.now = () => sky('NEAR', '2026-12-22T07:20:00Z');
      const photo = tinyJpeg(51);
      const looked = await call('POST', '/driver/orders/' + made.id + '/rain-photo-check', driver.token, { photo });
      expect(looked.statusCode, looked.body).toBe(200);
      expect(looked.json().data).toEqual({ checked: true, ...seesRain });
      expect((await switchTo(driver.token, made.id, true, photo)).statusCode).toBe(200);
      // The photo was looked at once; saving it uses that answer.
      expect(assess).toHaveBeenCalledTimes(1);
      const [change] = (await adminDetail(made.id)).rain_changes;
      expect(change).toMatchObject({ by: 'DRIVER', automatic: false, rain: true, taken_at: evidence.taken_at, latitude: PICKUP.latitude, longitude: PICKUP.longitude, accuracy_m: 12, photo_check: seesRain, weather: { available: true, level: 'NEAR', nearest_km: 8.3, observed_at: '2026-12-22T07:20:00.000Z', basis: 'PHONE' } });
      const text = await notice(made.id);
      expect(text).toContain('menyalakan charge hujan');
      expect(text).toContain('satelit pukul 14.20 WIB mencatat hujan 8,3 km dari lokasi');
      expect(text).toContain('foto terlihat hujan');
    });

    it('foto yang dikirim tanpa dicek dulu tetap dicek setelah tersimpan, tanpa membuat driver menunggu', async () => {
      const { driver, made } = await ready();
      let answer: (value: RainPhotoCheck) => void = () => undefined;
      assess.mockImplementation(() => new Promise<RainPhotoCheck>((resolve) => { answer = resolve; }));
      expect((await switchTo(driver.token, made.id, true, tinyJpeg(52))).statusCode).toBe(200);
      expect((await adminDetail(made.id)).rain_changes[0]).toMatchObject({ rain: true, photo_check: null });
      const doubt: RainPhotoCheck = { verdict: 'TIDAK_HUJAN', reason: 'Jalan kering dan langit cerah.' };
      await vi.waitFor(() => expect(assess).toHaveBeenCalledTimes(1));
      answer(doubt);
      await vi.waitFor(async () => expect((await adminDetail(made.id)).rain_changes[0]!.photo_check).toEqual(doubt));
      expect((await adminDetail(made.id)).events.filter((event) => event.event_type === 'order.rain_photo_checked')).toEqual([]);
    });

    it('layanan AI mati tidak menghalangi foto', async () => {
      const { driver, made } = await ready();
      assess.mockRejectedValue(new Error('down'));
      const photo = tinyJpeg(53);
      expect((await call('POST', '/driver/orders/' + made.id + '/rain-photo-check', driver.token, { photo })).json().data).toEqual({ checked: false, verdict: null, reason: null });
      expect((await switchTo(driver.token, made.id, true, photo, null)).statusCode).toBe(200);
      const view = await adminDetail(made.id);
      expect(view.charge_flags.rain).toBe(true);
      // An older app sends the photo alone: the server's own clock and last GPS ping stand in.
      expect(view.rain_changes[0]).toMatchObject({ rain: true, photo_check: null, latitude: PICKUP.latitude, longitude: PICKUP.longitude, weather: { basis: 'LAST_PING' } });
      expect(Date.parse(view.rain_changes[0]!.taken_at!)).toBeGreaterThan(Date.now() - 60_000);
    });

    it('satelit yang lambat tidak menahan penyimpanan foto', async () => {
      const { driver, made } = await ready();
      satellite.now = () => new Promise<RainReading>(() => undefined);
      expect((await switchTo(driver.token, made.id, true, tinyJpeg(54))).statusCode).toBe(200);
      expect((await adminDetail(made.id)).rain_changes[0]).toMatchObject({ rain: true, weather: { available: false } });
    }, 12_000);

    it('foto hanya bisa dicek untuk order sendiri', async () => {
      const { made } = await ready();
      const other = await newDriver();
      expect((await call('POST', '/driver/orders/' + made.id + '/rain-photo-check', other.token, { photo: tinyJpeg(55) })).statusCode).toBe(404);
      expect(assess).not.toHaveBeenCalled();
    });
  });

  describe('mengubah charge hujan tidak mengubah hal lain di order', () => {
    const evidence = { taken_at: new Date().toISOString(), ...PICKUP };
    const back = (minutes: number) => new Date(Date.now() - minutes * 60_000);

    it('waktu tunggu tetap dihitung dari Tiba di Pickup sampai Pesanan Diambil', async () => {
      const driver = await newDriver();
      await ping(driver.driverId, PICKUP);
      const made = await create(driver.token);
      await pickedUp(driver.token, made.id);
      // Arrived 90 minutes ago and picked up 5 minutes later, so no waiting charge; the rain only started now, with the order still at Pesanan Diambil.
      for (const [step, minutes] of [['ARRIVED_PICKUP', 90], ['PICKED_UP', 85]] as const) await resources.db.update(orderEvents).set({ occurredAt: back(minutes) }).where(and(eq(orderEvents.orderId, made.id), eq(orderEvents.eventType, 'order.progress'), eq(orderEvents.toStatus, step)));
      const before = (await detail(driver.token, made.id)).additional_charge;
      const photo = await call('POST', '/driver/orders/' + made.id + '/pickup-details', driver.token, { rain: true, rain_photo: tinyJpeg(71), rain_photo_info: evidence });
      expect(photo.statusCode, photo.body).toBe(200);
      expect((await detail(driver.token, made.id)).additional_charge).toBe(before + 3000);
      const off = await call('POST', '/admin/orders/' + made.id + '/rain-set', ops.token, { rain: false, reason: 'Foto tidak menunjukkan hujan' });
      expect(off.statusCode, off.body).toBe(200);
      expect((await detail(driver.token, made.id)).additional_charge).toBe(before);
    });

    it('foto nota pelanggan tetap ada di halaman invoice', async () => {
      const driver = await newDriver();
      await ping(driver.driverId, PICKUP);
      const made = await create(driver.token);
      const link = made.portal_url.replace('/portal/', '');
      for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP']) await press(driver.token, made.id, step);
      await press(driver.token, made.id, 'PICKED_UP', { evidence_photo: tinyJpeg(72) });
      const nota = () => app.inject({ method: 'GET', url: '/api/v1/public/orders/' + link + '/nota' });
      expect((await nota()).statusCode).toBe(200);
      const photo = await call('POST', '/driver/orders/' + made.id + '/pickup-details', driver.token, { rain: true, rain_photo: tinyJpeg(73), rain_photo_info: evidence });
      expect(photo.statusCode, photo.body).toBe(200);
      expect((await nota()).statusCode).toBe(200);
    });
  });

  describe('bukti hujan untuk admin', () => {
    it('membaca ulang satelit di setiap langkah dan foto order, juga setelah order selesai', async () => {
      const driver = await newDriver();
      await ping(driver.driverId, PICKUP);
      const made = await create(driver.token);
      await vi.waitFor(async () => expect((await adminDetail(made.id)).rain_identified).not.toBeNull());
      for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP']) await press(driver.token, made.id, step, PICKUP);
      expect((await call('POST', '/driver/orders/' + made.id + '/pickup-details', driver.token, { rain: true, rain_photo: tinyJpeg(61) })).statusCode).toBe(200);
      await press(driver.token, made.id, 'GOING_TO_CUSTOMER', PICKUP);
      await press(driver.token, made.id, 'ARRIVED_CUSTOMER', DESTINATION);
      await press(driver.token, made.id, 'COMPLETED', DESTINATION);
      satellite.past = (latitude, longitude, at) => sky(near({ latitude, longitude }, DESTINATION) ? 'HERE' : 'NONE', at);
      const answer = await call('GET', '/admin/orders/' + made.id + '/rain-evidence', ops.token);
      expect(answer.statusCode, answer.body).toBe(200);
      const { rows } = answer.json().data as { rows: (Identified & { step: string })[] };
      expect(rows.map((row) => [row.step, row.level])).toEqual([
        ['CREATED', 'NONE'], ['GOING_TO_PICKUP', 'NONE'], ['ARRIVED_PICKUP', 'NONE'], ['PICKED_UP', 'NONE'], ['PHOTO', 'NONE'], ['GOING_TO_CUSTOMER', 'NONE'], ['ARRIVED_CUSTOMER', 'HERE'], ['COMPLETED', 'HERE'],
      ]);
      expect((await call('GET', '/admin/orders/' + made.id + '/rain-evidence', driver.token)).statusCode).toBe(403);
    });
  });
});
