import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { authHeader, createActor, createArea, createDriver, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Driver announcements (Owner/admin broadcast)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let ops: { userId: string; token: string };
  let driverA: { userId: string; driverId: string; token: string };
  let driverB: { userId: string; driverId: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'ANN');
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3030));
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Info');
    driverA = await createDriver(resources.db, areaId);
    driverB = await createDriver(resources.db, areaId);
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('reaches every driver at once, and each driver has their own read state', async () => {
    const title = 'Libur Nasional ' + Date.now();
    const created = await call('POST', '/admin/announcements', ops.token, { title, body: 'Kantor tutup besok, order tetap jalan seperti biasa.' });
    expect(created.statusCode).toBe(200);
    const id = created.json().data.id as string;

    const findOwn = (rows: { id: string; read: boolean }[]) => rows.find((row) => row.id === id)!;
    const forA = (await call('GET', '/driver/announcements', driverA.token)).json().data;
    expect(findOwn(forA)).toMatchObject({ title, read: false });

    await call('POST', '/driver/announcements/' + id + '/read', driverA.token, {});
    expect(findOwn((await call('GET', '/driver/announcements', driverA.token)).json().data).read).toBe(true);
    // Driver B never marked it read — their own state is unaffected by driver A's.
    expect(findOwn((await call('GET', '/driver/announcements', driverB.token)).json().data).read).toBe(false);
  });

  it('lists what was sent for admin, and rejects a driver trying to compose one', async () => {
    const list = await call('GET', '/admin/announcements', ops.token);
    expect(list.statusCode).toBe(200);
    expect(list.json().data.length).toBeGreaterThan(0);
    expect((await call('POST', '/admin/announcements', driverA.token, { title: 'x', body: 'y' })).statusCode).toBe(403);
  });

  it('rejects an empty title or body', async () => {
    expect((await call('POST', '/admin/announcements', ops.token, { title: '', body: 'isi' })).statusCode).toBe(400);
    expect((await call('POST', '/admin/announcements', ops.token, { title: 'judul', body: '' })).statusCode).toBe(400);
  });
});
