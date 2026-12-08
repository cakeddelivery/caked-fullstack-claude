import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { authHeader, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Customer saved addresses: three slots per customer', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  const call = (method: 'GET' | 'PUT' | 'DELETE' | 'POST', url: string, token: string | null, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const guest = async (): Promise<string> => (await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name: 'Pelanggan Alamat' })).json().data.session.access_token as string;

  beforeAll(async () => { await prepareDatabase(resources.db); app = await buildApp(testConfig(databaseUrl!, storageDir, 3040)); });
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('saves, replaces, lists and clears slots, and only for the signed-in customer', async () => {
    const mine = await guest();
    const other = await guest();
    expect((await call('GET', '/customer/addresses', null)).statusCode).toBe(401);
    expect((await call('GET', '/customer/addresses', mine)).json().data).toEqual([]);
    const body = { label: 'RUMAH', address: 'Jl. Sunan Giri No. 3', region_name: 'Tumenggungan' };
    expect((await call('PUT', '/customer/addresses/1', mine, body)).statusCode).toBe(200);
    expect((await call('PUT', '/customer/addresses/2', mine, { ...body, label: 'KANTOR' })).statusCode).toBe(200);
    expect((await call('PUT', '/customer/addresses/1', mine, { ...body, label: 'SEKOLAH' })).statusCode).toBe(200);
    const list = (await call('GET', '/customer/addresses', mine)).json().data as { slot: number; label: string }[];
    expect(list.map((row) => [row.slot, row.label])).toEqual([[1, 'SEKOLAH'], [2, 'KANTOR']]);
    expect((await call('GET', '/customer/addresses', other)).json().data).toEqual([]);
    expect((await call('DELETE', '/customer/addresses/1', mine)).statusCode).toBe(200);
    expect(((await call('GET', '/customer/addresses', mine)).json().data as unknown[]).length).toBe(1);
  });

  it('rejects a fourth slot and an unknown label', async () => {
    const token = await guest();
    const body = { label: 'RUMAH', address: 'Jl. Sunan Giri No. 3', region_name: 'Tumenggungan' };
    expect((await call('PUT', '/customer/addresses/4', token, body)).statusCode).toBe(400);
    expect((await call('PUT', '/customer/addresses/1', token, { ...body, label: 'GUDANG' })).statusCode).toBe(400);
  });

  it('keeps the map point of an address and returns it; a save without a point clears it; half a point is rejected', async () => {
    const token = await guest();
    const body = { label: 'RUMAH', address: 'Jl. Sunan Giri No. 3', region_name: 'Tumenggungan' };
    expect((await call('PUT', '/customer/addresses/1', token, { ...body, latitude: -7.1194, longitude: 112.4094 })).statusCode).toBe(200);
    expect((await call('GET', '/customer/addresses', token)).json().data[0]).toMatchObject({ slot: 1, latitude: -7.1194, longitude: 112.4094 });
    expect((await call('PUT', '/customer/addresses/1', token, { ...body, latitude: -7.1194 })).statusCode).toBe(400);
    expect((await call('PUT', '/customer/addresses/1', token, { ...body, latitude: 95, longitude: 112.4 })).statusCode).toBe(400);
    expect((await call('PUT', '/customer/addresses/1', token, body)).statusCode).toBe(200);
    expect((await call('GET', '/customer/addresses', token)).json().data[0]).toMatchObject({ latitude: null, longitude: null });
  });
});
