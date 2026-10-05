import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { drivers, users } from '../src/db/schema.js';
import { authHeader, createActor, createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Data Pengguna: Owner edits any person directly, elevated and audited (Owner, 5 Okt 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-people-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string };
  let notElevated: { token: string };
  let areaId = '';
  let otherAreaId = '';
  let driver: { userId: string; driverId: string; token: string };
  const rnd = () => String(Math.floor(1e15 + Math.random() * 9e15));
  const ownNik = rnd(); const newNik = rnd(); const otherNik = rnd(); const thirdNik = rnd();

  const call = (method: 'GET' | 'PATCH', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'PPL');
    otherAreaId = await createArea(resources.db, 'PPM');
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3023));
    owner = await createActor(resources.db, 'OWNER', 'Owner Data Pengguna', { type: 'GLOBAL' }, { elevated: true });
    notElevated = await createActor(resources.db, 'OWNER', 'Owner belum elevated');
    driver = await createDriver(resources.db, areaId, { bidStatus: 'OFF_BID', nik: ownNik });
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('reads a driver with NIK, area, and vehicle, then updates the driver block', async () => {
    const read = await call('GET', '/owner/people/' + driver.userId, owner.token);
    expect(read.statusCode).toBe(200);
    expect(read.json().data.driver).toMatchObject({ nik: ownNik, area_id: areaId });

    const newPhone = uniquePhone();
    const patched = await call('PATCH', '/owner/people/' + driver.userId, owner.token, {
      display_name: 'Nama Baru Driver', whatsapp_number: newPhone, driver: { nik: newNik, area_id: otherAreaId, vehicle: { brand_model: 'Honda Beat 2020', plate_number: 'L 1234 AB', manufacture_year: 2020 } },
    });
    expect(patched.statusCode).toBe(200);
    const [user] = await resources.db.select().from(users).where(eq(users.id, driver.userId));
    expect(user).toMatchObject({ displayName: 'Nama Baru Driver', whatsappNumber: newPhone });
    const [row] = await resources.db.select().from(drivers).where(eq(drivers.id, driver.driverId));
    expect(row).toMatchObject({ nik: newNik, areaId: otherAreaId });
  });

  it('refuses a NIK already used by another driver', async () => {
    const second = await createDriver(resources.db, areaId, { bidStatus: 'OFF_BID', nik: otherNik });
    const res = await call('PATCH', '/owner/people/' + second.userId, owner.token, { driver: { nik: newNik } });
    expect(res.statusCode).toBe(409);
  });

  it('refuses a WhatsApp number that belongs to someone else', async () => {
    const other = await createActor(resources.db, 'OWNER', 'Pemilik nomor lain');
    const [otherUser] = await resources.db.select().from(users).where(eq(users.id, other.userId!));
    const res = await call('PATCH', '/owner/people/' + driver.userId, owner.token, { whatsapp_number: otherUser!.whatsappNumber });
    expect(res.statusCode).toBe(409);
  });

  it('needs an elevated Owner session to change anything', async () => {
    const res = await call('PATCH', '/owner/people/' + driver.userId, notElevated.token, { display_name: 'Coba' });
    expect(res.statusCode).toBe(403);
  });

  it('rejects an empty change and driver fields on a non-driver', async () => {
    expect((await call('PATCH', '/owner/people/' + driver.userId, owner.token, {})).statusCode).toBe(400);
    const plain = await createActor(resources.db, 'FINANCE_ADMIN', 'Staf Keuangan');
    expect((await call('PATCH', '/owner/people/' + plain.userId!, owner.token, { driver: { nik: thirdNik } })).statusCode).toBe(422);
  });

  it('keeps a random id out of reach', async () => {
    expect((await call('PATCH', '/owner/people/' + randomUUID(), owner.token, { display_name: 'Tidak ada' })).statusCode).toBe(404);
  });
});
