import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings } from '../src/db/schema.js';
import { ACCESS_CLOSURE_KEY, closedPage, closureActive, parseClosure } from '../src/modules/settings/access-closure.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();
const APP = 'app.example.test';
const ADMIN = 'admin.example.test';
const DRIVER = 'driver.example.test';
const MERCHANT = 'merchant.example.test';

describe('Mode Tutup Akses: pure rules', () => {
  const state = { enabled: true, opens_at: '2027-01-01T00:00:00+07:00', message: '' };
  it('is closed before the opening time and open from that moment on, with no scheduler', () => {
    expect(closureActive(state, new Date('2026-12-31T16:59:59Z'))).toBe(true);
    expect(closureActive(state, new Date('2026-12-31T17:00:00Z'))).toBe(false);
    expect(closureActive({ ...state, enabled: false }, new Date('2026-12-30T00:00:00Z'))).toBe(false);
    expect(closureActive({ ...state, opens_at: null }, new Date('2030-01-01T00:00:00Z'))).toBe(true);
    expect(closureActive(null, new Date())).toBe(false);
  });
  it('rejects a malformed setting instead of closing the app by accident', () => {
    expect(parseClosure({ enabled: true, opens_at: '1 Januari', message: '' })).toBeNull();
    expect(parseClosure('x')).toBeNull();
    expect(parseClosure(state)).toEqual(state);
  });
  it('escapes the message in the closed page and shows the opening time in WIB', () => {
    const page = closedPage({ ...state, message: '<script>alert(1)</script>' });
    expect(page).not.toContain('<script>');
    expect(page).toContain('WIB');
  });
});

describe.skipIf(!databaseUrl)('Mode Tutup Akses: the whole app is closed except for the Owner (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  const config = {
    ...testConfig(databaseUrl!, '/tmp/access-closure-test', 3093), allowedOrigin: 'https://' + APP, adminOrigin: 'https://' + ADMIN, driverOrigin: 'https://' + DRIVER, merchantOrigin: 'https://' + MERCHANT,
    corsOrigins: ['https://' + APP, 'https://' + ADMIN, 'https://' + DRIVER, 'https://' + MERCHANT],
  };
  let counter = 0;
  const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];
  const setClosure = async (value: unknown) => {
    if (value === null) { await resources.db.delete(appSettings).where(eq(appSettings.key, ACCESS_CLOSURE_KEY)); return; }
    await resources.db.insert(appSettings).values({ key: ACCESS_CLOSURE_KEY, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
  };
  // The gate caches the setting for a few seconds, so each scenario builds its own app after writing the setting.
  const freshApp = async () => { const app = await buildApp(config); apps.push(app); return app; };
  const on = (app: Awaited<ReturnType<typeof buildApp>>, host: string, url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers: { ...headers, host }, remoteAddress: `10.9.${Math.floor(++counter / 250)}.${counter % 250}` });
  const future = new Date(Date.now() + 3600_000).toISOString();

  beforeAll(async () => { await prepareDatabase(resources.db); });
  afterAll(async () => { await setClosure(null); for (const app of apps) await app.close(); await resources.client.end(); });

  it('shows the closed page on the customer, driver and merchant hosts, JSON on their API, and still serves health', async () => {
    await setClosure({ enabled: true, opens_at: future, message: 'Sedang disiapkan.' });
    const app = await freshApp();
    for (const host of [APP, DRIVER, MERCHANT]) {
      const page = await on(app, host, '/');
      expect(page.statusCode).toBe(503);
      expect(page.headers['content-type']).toContain('text/html');
      expect(page.body).toContain('Sedang disiapkan.');
      const api = await on(app, host, '/api/v1/auth/me');
      expect(api.statusCode).toBe(503);
      expect(api.json().error.code).toBe('ACCESS_CLOSED');
    }
    expect((await on(app, APP, '/health')).statusCode).toBe(200);
  });

  it('lets only the Owner stay signed in, and only the Owner sign in on the admin host', async () => {
    await setClosure({ enabled: true, opens_at: future, message: '' });
    const app = await freshApp();
    const owner = await createActor(resources.db, 'OWNER', 'Owner uji', { type: 'GLOBAL' }, { elevated: true });
    const finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance uji', { type: 'GLOBAL' }, { elevated: true });
    expect((await on(app, ADMIN, '/api/v1/auth/me', authHeader(owner.token))).statusCode).toBe(200);
    const blocked = await on(app, ADMIN, '/api/v1/auth/me', authHeader(finance.token));
    expect(blocked.statusCode).toBe(423);
    expect(blocked.json().error.code).toBe('ACCESS_CLOSED');
  });

  it('opens by itself once the opening time has passed, and when the closure is removed', async () => {
    await setClosure({ enabled: true, opens_at: new Date(Date.now() - 1000).toISOString(), message: '' });
    const passed = await freshApp();
    expect((await on(passed, APP, '/')).statusCode).toBe(200);
    const finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance uji', { type: 'GLOBAL' }, { elevated: true });
    expect((await on(passed, ADMIN, '/api/v1/auth/me', authHeader(finance.token))).statusCode).toBe(200);

    await setClosure(null);
    const none = await freshApp();
    expect((await on(none, DRIVER, '/')).statusCode).toBe(200);
  });
});
