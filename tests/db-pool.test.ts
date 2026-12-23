import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { createAuthService } from '../src/modules/auth/service.js';
import { runHealthChecks } from '../src/modules/health/checks.js';
import { invalidatePricingCache, loadPricingContext } from '../src/modules/pricing/context.js';
import { errorTrace } from '../src/shared/error-trace.js';
import { within } from '../src/shared/within.js';
import { createActor, createArea, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Staging stopped answering on 23 Des 2026 with its process alive and nothing in the log: every request was waiting for a database connection. */
describe.skipIf(!databaseUrl)('A small or busy database pool', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-db-pool-'));
  const resources = createDatabase(databaseUrl!);
  const config = testConfig(databaseUrl!, storageDir, 3319);

  beforeAll(async () => { await prepareDatabase(resources.db); });
  afterAll(async () => { await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  /** Runs `work` while every connection of a pool of two is taken by an open transaction. */
  async function whilePoolIsFull<T>(pool: ReturnType<typeof createDatabase>, work: () => Promise<T>): Promise<T> {
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    let taken = 0;
    const holders = [1, 2].map(() => pool.db.transaction(async (tx) => { await tx.execute(sql`select 1`); taken += 1; await held; }));
    try {
      await expect.poll(() => taken).toBe(2);
      return await work();
    } finally { release(); await Promise.all(holders); }
  }

  it('signs people in at the same moment without waiting for a second connection', async () => {
    const people = await Promise.all(Array.from({ length: 6 }, (_, index) => createActor(resources.db, 'OPS_ADMIN', 'Pool ' + index + ' ' + randomUUID().slice(0, 6))));
    const pool = createDatabase(databaseUrl!, 2);
    try {
      const service = createAuthService(pool.db, config);
      const signIns = Promise.all(people.map((person) => service.loginAsUser(person.userId, { name: 'Uji', platform: 'web' }, 'req-pool-' + randomUUID())));
      const answer = await within<Awaited<typeof signIns> | null>(8_000, signIns, null);
      expect(answer, 'every sign-in finished').not.toBeNull();
      expect(answer!.every((session) => session.roles.some((role) => role.role === 'OPS_ADMIN'))).toBe(true);
    } finally { await pool.client.end({ timeout: 0 }); }
  });

  it('prices inside a transaction without waiting for prices another request is still fetching', async () => {
    const areaId = await createArea(resources.db, 'DP');
    const pool = createDatabase(databaseUrl!, 2);
    invalidatePricingCache();
    try {
      let bothOpen = () => {};
      const open = new Promise<void>((resolve) => { bothOpen = resolve; });
      let taken = 0;
      let outside: Promise<unknown> = Promise.resolve();
      const orders = [1, 2].map(() => pool.db.transaction(async (tx) => {
        await tx.execute(sql`select 1`);
        // The second one finds the pool full, starts the shared read that now has to queue, and lets both go on.
        if (++taken === 2) { outside = loadPricingContext(pool.db, areaId, 'ED_SEND'); bothOpen(); }
        await open;
        return (await loadPricingContext(tx, areaId, 'ED_SEND')).rules.service.code;
      }));
      expect(await within<string[] | null>(5_000, Promise.all(orders), null)).toEqual(['ED_SEND', 'ED_SEND']);
      await outside;
    } finally { invalidatePricingCache(); await pool.client.end({ timeout: 0 }); }
  });

  it('says the process is alive while the database is locked, so the proxy does not take every portal offline', async () => {
    const app = await buildApp(config);
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    let locked = false;
    const lock = resources.db.transaction(async (tx) => { await tx.execute(sql`lock table app_settings in access exclusive mode`); locked = true; await held; });
    try {
      await expect.poll(() => locked).toBe(true);
      for (const url of ['/health/live', '/api/v1/health/live']) {
        const response = await within(2_000, app.inject(url), null);
        expect(response?.statusCode, url).toBe(200);
      }
    } finally { release(); await lock; await app.close(); }
  });

  it('reports the database as failing when no connection comes free, instead of never answering', async () => {
    const pool = createDatabase(databaseUrl!, 2);
    try {
      const checks = await whilePoolIsFull(pool, () => within(4_000, runHealthChecks(pool.db, 300), null));
      expect(checks?.db).toEqual({ status: 'fail', detail: { reason: 'TIMEOUT' } });
      expect((await runHealthChecks(pool.db)).db).toEqual({ status: 'ok' });
    } finally { await pool.client.end({ timeout: 0 }); }
  });

  it('names a database error for the log without any of its data', async () => {
    const error = await resources.db.execute(sql`select ${'rahasia-pelanggan'}::int`).then(() => null, (reason: unknown) => reason);
    const trace = errorTrace(error);
    expect(trace).toMatchObject({ error_name: 'PostgresError', error_code: '22P02' });
    expect(JSON.stringify(trace)).not.toContain('rahasia-pelanggan');
  });
});

describe('What the log says about an error', () => {
  it('keeps only names, codes and places in our code', () => {
    const trace = errorTrace(new TypeError('Nomor 0812 tidak dikenal'));
    expect(trace.error_name).toBe('TypeError');
    expect(trace.error_at).toMatch(/db-pool\.test\.ts:\d+/);
    expect(JSON.stringify(trace)).not.toContain('0812');
  });
  it('copes with anything that can be thrown', () => {
    expect(errorTrace('x')).toEqual({ error_name: 'string' });
    expect(errorTrace(null)).toEqual({ error_name: 'object' });
    expect(errorTrace(Object.assign(new Error('x'), { code: 'isi bebas 0812' })).error_code).toBeUndefined();
  });
});
