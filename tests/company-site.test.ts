import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings } from '../src/db/schema.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();
// 1x1 PNG, large enough to pass the minimum length check of the upload schema.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe.skipIf(!databaseUrl)('Company profile site settings', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const siteDir = mkdtempSync(join(tmpdir(), 'cak-ed-site-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string };
  let ops: { token: string };
  const call = (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const content = { hero_title: 'Judul baru dari Admin', hero_description: 'Deskripsi baru untuk situs.', primary_label: 'Pesan Sekarang', secondary_label: 'Tanya via WA' };

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp({ ...testConfig(databaseUrl!, storageDir, 3071), companySiteDir: siteDir });
    owner = await createActor(resources.db, 'OWNER', 'Owner Situs', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Situs');
    await resources.db.delete(appSettings).where(eq(appSettings.key, 'company_site'));
  });
  afterAll(async () => {
    await resources.db.delete(appSettings).where(eq(appSettings.key, 'company_site'));
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
    rmSync(siteDir, { recursive: true, force: true });
  });

  it('starts with the default text and no banner', async () => {
    const response = await call('GET', '/admin/settings/company-site', owner.token);
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({ hero_title: 'Antar cepat, belanja mudah, sampai selamat.', banner_url: null, publish_configured: true });
    expect((await app.inject({ method: 'GET', url: '/api/v1/public/company-site/banner' })).statusCode).toBe(404);
  });

  it('only the Owner changes it, and a save writes the config file the static site reads', async () => {
    expect((await call('PUT', '/admin/settings/company-site', ops.token, content)).statusCode).toBe(403);
    expect(existsSync(join(siteDir, 'site-config.json'))).toBe(false);
    expect((await call('PUT', '/admin/settings/company-site', owner.token, { ...content, hero_title: '' })).statusCode).toBe(400);
    const saved = await call('PUT', '/admin/settings/company-site', owner.token, content);
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data.published).toBe(true);
    expect(JSON.parse(readFileSync(join(siteDir, 'site-config.json'), 'utf8'))).toMatchObject({ ...content, banner_file: null });
  });

  it('publishes an uploaded banner, serves it publicly and can go back to the default', async () => {
    const uploaded = await call('POST', '/admin/settings/company-site/banner', owner.token, { image: PNG });
    expect(uploaded.statusCode).toBe(200);
    expect(uploaded.json().data.banner_url).toContain('/api/v1/public/company-site/banner');
    expect(JSON.parse(readFileSync(join(siteDir, 'site-config.json'), 'utf8')).banner_file).toBe('banner-hero.png');
    expect(existsSync(join(siteDir, 'banner-hero.png'))).toBe(true);
    const image = await app.inject({ method: 'GET', url: '/api/v1/public/company-site/banner' });
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toContain('image/png');
    expect((await call('POST', '/admin/settings/company-site/banner', owner.token, { image: 'data:image/png;base64,AAAA' + 'A'.repeat(80) })).statusCode).toBe(400);

    const reset = await call('DELETE', '/admin/settings/company-site/banner', owner.token);
    expect(reset.statusCode).toBe(200);
    expect(reset.json().data.banner_url).toBeNull();
    expect(existsSync(join(siteDir, 'banner-hero.png'))).toBe(false);
    expect(JSON.parse(readFileSync(join(siteDir, 'site-config.json'), 'utf8')).banner_file).toBeNull();
  });
});
