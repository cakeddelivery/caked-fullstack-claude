import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings } from '../src/db/schema.js';
import { pngSize } from '../src/modules/settings/app-icons.js';
import { renderHtml } from '../src/shared/share-meta.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();
/** Signature + IHDR header with the given size, then padding: enough for the header check without encoding a real picture. */
const png = (width: number, height: number, padding = 100): string => {
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8); header.write('IHDR', 12, 'latin1'); header.writeUInt32BE(width, 16); header.writeUInt32BE(height, 20);
  return 'data:image/png;base64,' + Buffer.concat([header, Buffer.alloc(padding, 7)]).toString('base64');
};

describe('PNG header reader', () => {
  it('reads the size and rejects anything that is not a PNG header', () => {
    expect(pngSize(Buffer.from(png(512, 512).split(',')[1]!, 'base64'))).toEqual({ width: 512, height: 512 });
    expect(pngSize(Buffer.alloc(40))).toBeNull();
  });
});

describe('Share meta per role', () => {
  it('gives each portal host its own icon and home-screen title', () => {
    const html = renderHtml('index.html', 'driver', 'driver.caked.id');
    expect(html).toContain('rel="apple-touch-icon" href="/api/v1/public/app-icon/driver"');
    expect(html).toContain('name="apple-mobile-web-app-title" content="Cak Ed Driver"');
    expect(renderHtml('index.html', 'other', 'localhost:3000')).toContain('href="/icons/icon-192.png"');
  });
});

describe.skipIf(!databaseUrl)('App icons and per-role manifest', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string };
  let ops: { token: string };
  const call = (method: 'GET' | 'POST' | 'DELETE', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const manifest = async (host: string) => (await app.inject({ url: '/manifest.webmanifest', headers: { host } })).json() as { name: string; short_name: string; icons: { src: string; purpose: string }[] };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp({ ...testConfig(databaseUrl!, storageDir, 3072), adminOrigin: 'https://admin.test.id', driverOrigin: 'https://driver.test.id', merchantOrigin: 'https://merchant.test.id' });
    owner = await createActor(resources.db, 'OWNER', 'Owner Ikon', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Ikon');
    await resources.db.delete(appSettings).where(eq(appSettings.key, 'app_icons'));
  });
  afterAll(async () => {
    await resources.db.delete(appSettings).where(eq(appSettings.key, 'app_icons'));
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('names each app after its role and falls back to the default icons', async () => {
    for (const [host, name] of [['admin.test.id', 'Cak Ed Admin'], ['driver.test.id', 'Cak Ed Driver'], ['merchant.test.id', 'Cak Ed Merchant']] as const) {
      const body = await manifest(host);
      expect(body.name).toBe(name);
      expect(body.icons[0]!.src).toBe('/icons/icon-192.png');
    }
    // The customer host (marketplace) installs as plain "Cak Ed"; unknown hosts keep the generic partner name.
    expect((await manifest('localhost:3072')).name).toBe('Cak Ed');
    expect((await manifest('unknown.example.org')).name).toBe('Cak Ed Mitra');
    const icon = await app.inject({ url: '/api/v1/public/app-icon/driver' });
    expect(icon.statusCode).toBe(200);
    expect(icon.headers['content-type']).toContain('image/png');
    expect((await app.inject({ url: '/api/v1/public/app-icon/other' })).statusCode).toBe(400);
  });

  it('refuses wrong format, shape or size, and only the Owner uploads', async () => {
    expect((await call('POST', '/admin/settings/app-icons/driver', ops.token, { image: png(512, 512) })).statusCode).toBe(403);
    const jpeg = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(120, 1)]).toString('base64');
    expect((await call('POST', '/admin/settings/app-icons/driver', owner.token, { image: jpeg })).statusCode).toBe(400);
    expect((await call('POST', '/admin/settings/app-icons/driver', owner.token, { image: png(512, 256) })).json().error.message).toContain('persegi');
    expect((await call('POST', '/admin/settings/app-icons/driver', owner.token, { image: png(128, 128) })).statusCode).toBe(400);
    expect((await call('POST', '/admin/settings/app-icons/driver', owner.token, { image: png(2048, 2048) })).statusCode).toBe(400);
    expect((await call('POST', '/admin/settings/app-icons/driver', owner.token, { image: png(512, 512, 510_000) })).statusCode).toBe(400);
    expect((await call('POST', '/admin/settings/app-icons/nobody', owner.token, { image: png(512, 512) })).statusCode).toBe(400);
  });

  it('an uploaded icon reaches that role only, and can go back to the default', async () => {
    const saved = await call('POST', '/admin/settings/app-icons/driver', owner.token, { image: png(512, 512) });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data.roles.find((item: { role: string }) => item.role === 'driver')).toMatchObject({ custom: true });
    const driver = await manifest('driver.test.id');
    expect(driver.icons.map((item) => item.purpose)).toContain('maskable');
    expect(driver.icons[0]!.src).toMatch(/^\/api\/v1\/public\/app-icon\/driver\?v=\d+$/);
    expect((await manifest('merchant.test.id')).icons[0]!.src).toBe('/icons/icon-192.png');
    const served = await app.inject({ url: driver.icons[0]!.src });
    expect(Buffer.from(served.rawPayload).subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(Buffer.from(served.rawPayload).readUInt32BE(16)).toBe(512);

    expect((await call('DELETE', '/admin/settings/app-icons/driver', ops.token)).statusCode).toBe(403);
    expect((await call('DELETE', '/admin/settings/app-icons/driver', owner.token)).statusCode).toBe(200);
    expect((await manifest('driver.test.id')).icons[0]!.src).toBe('/icons/icon-192.png');
    const listed = await call('GET', '/admin/settings/app-icons', owner.token);
    expect(listed.statusCode).toBe(200);
    expect(listed.json().data.limits).toMatchObject({ format: 'PNG', min_px: 512, max_px: 1024, max_bytes: 500_000 });
  });
});
