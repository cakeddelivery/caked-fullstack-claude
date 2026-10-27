import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { serviceApiKeys } from '../src/db/schema.js';
import { authHeader, createActor, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('API keys for Hermes: 90 days, daily quota, revocable (Owner, 6 Okt 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-apikeys-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string; userId: string };
  let ops: { token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({
      method, url: '/api/v1' + url,
      headers: { ...(token ? authHeader(token) : {}), ...headers, ...(method === 'POST' ? idem() : {}), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
    });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3041));
    owner = await createActor(resources.db, 'OWNER', 'Owner API Key', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops API Key');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('creating or revoking a key needs Verifikasi tambahan, like other sensitive actions', async () => {
    const plain = await createActor(resources.db, 'OWNER', 'Owner tanpa verifikasi tambahan', { type: 'GLOBAL' });
    const refused = await call('POST', '/owner/api-keys', plain.token, { name: 'Tanpa elevasi', days: 30, daily_quota: 5 });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe('ELEVATION_REQUIRED');
    const created = (await call('POST', '/owner/api-keys', owner.token, { name: 'Untuk dicabut', days: 30, daily_quota: 5 })).json().data as { id: string };
    expect((await call('POST', '/owner/api-keys/' + created.id + '/revoke', plain.token, {})).json().error.code).toBe('ELEVATION_REQUIRED');
  });

  it('the Owner creates a 90-day key with a quota; the key is returned once and the list never shows it', async () => {
    const created = await call('POST', '/owner/api-keys', owner.token, { name: 'Hermes finance', days: 90, daily_quota: 2 });
    expect(created.statusCode).toBe(201);
    const data = created.json().data as { key: string; status: string; days_left: number; daily_quota: number };
    expect(data.key.startsWith('cak_')).toBe(true);
    expect(data).toMatchObject({ status: 'ACTIVE', days_left: 90, daily_quota: 2 });

    const list = (await call('GET', '/owner/api-keys', owner.token)).json().data as Record<string, unknown>[];
    expect(list[0]).toMatchObject({ name: 'Hermes finance', status: 'ACTIVE', remaining_today: 2 });
    expect(JSON.stringify(list)).not.toContain(data.key);
    expect(list[0]).not.toHaveProperty('key_hash');
  });

  it('the key reads the operational report only, and the quota stops the third call of the day', async () => {
    const created = (await call('POST', '/owner/api-keys', owner.token, { name: 'Hermes kuota', days: 90, daily_quota: 2 })).json().data as { key: string };
    const headers = { 'x-cak-api-key': created.key };
    const first = await call('GET', '/reports/daily?date=2001-01-01', null, undefined, headers);
    expect(first.statusCode).toBe(200);
    expect(first.json().data).toMatchObject({ date: '2001-01-01', total_orders: 0 });
    expect(first.json().data).not.toHaveProperty('omset');
    expect(first.json().data).not.toHaveProperty('commission');
    expect((await call('GET', '/reports/daily?date=2001-01-01', null, undefined, headers)).statusCode).toBe(200);
    const third = await call('GET', '/reports/daily?date=2001-01-01', null, undefined, headers);
    expect(third.statusCode).toBe(429);
    expect(third.json().error.code).toBe('API_QUOTA_EXCEEDED');
  });

  it('a revoked key stops working at once', async () => {
    const created = (await call('POST', '/owner/api-keys', owner.token, { name: 'Hermes cabut', days: 90, daily_quota: 10 })).json().data as { id: string; key: string };
    const revoked = await call('POST', '/owner/api-keys/' + created.id + '/revoke', owner.token, {});
    expect(revoked.json().data.status).toBe('REVOKED');
    expect((await call('GET', '/reports/daily?date=2001-01-01', null, undefined, { 'x-cak-api-key': created.key })).statusCode).toBe(401);
  });

  it('an expired key is refused', async () => {
    const created = (await call('POST', '/owner/api-keys', owner.token, { name: 'Hermes kedaluwarsa', days: 1, daily_quota: 10 })).json().data as { id: string; key: string };
    await resources.db.update(serviceApiKeys).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(serviceApiKeys.id, created.id));
    expect((await call('GET', '/reports/daily?date=2001-01-01', null, undefined, { 'x-cak-api-key': created.key })).statusCode).toBe(401);
  });

  it('only the Owner manages keys, and a session without settlement access gets no full report', async () => {
    expect((await call('POST', '/owner/api-keys', ops.token, { name: 'Ops tidak boleh', days: 90, daily_quota: 10 })).statusCode).toBe(403);
    expect((await call('GET', '/owner/api-keys', ops.token)).statusCode).toBe(403);
    expect((await call('GET', '/reports/daily?date=2001-01-01', ops.token)).statusCode).toBe(403);
    const full = await call('GET', '/reports/daily?date=2001-01-01', owner.token);
    expect(full.statusCode).toBe(200);
    expect(full.json().data).toHaveProperty('omset');
  });
});
