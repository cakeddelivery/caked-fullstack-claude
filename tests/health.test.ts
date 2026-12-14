import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { dailyCloseRuns, notificationOutbox } from '../src/db/schema.js';
import { businessDate, previousBusinessDate } from '../src/shared/time.js';
import { prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('/health/ready: outbox backlog and daily-close staleness', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-health-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    await prepareDatabase(db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3099));
  });
  afterAll(async () => { await app.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  // This database is shared with other test files, so every case clears exactly what it is about to assert on.
  beforeEach(async () => {
    await db.delete(notificationOutbox);
    await db.delete(dailyCloseRuns);
  });

  const outboxRow = (overrides: Partial<typeof notificationOutbox.$inferInsert>) =>
    db.insert(notificationOutbox).values({ id: randomUUID(), kind: 'TEST', recipient: '+628123', body: 'x', dedupeKey: randomUUID(), status: 'PENDING', expiresAt: new Date(Date.now() + 3_600_000), ...overrides });

  it('reports healthy with no backlog and no daily-close history', async () => {
    const response = await app.inject('/api/v1/health/ready');
    expect(response.statusCode).toBe(200);
    expect(response.json().checks.outbox).toMatchObject({ status: 'ok' });
  });

  it('fails once too many messages have permanently failed', async () => {
    for (let i = 0; i < 6; i++) await outboxRow({ status: 'FAILED' });
    const response = await app.inject('/api/v1/health/ready');
    expect(response.statusCode).toBe(503);
    expect(response.json().checks.outbox).toMatchObject({ status: 'fail', detail: { failed: 6 } });
  });

  it('ignores permanently failed messages older than a day', async () => {
    for (let i = 0; i < 6; i++) await outboxRow({ status: 'FAILED', createdAt: new Date(Date.now() - 3 * 24 * 60 * 60_000) });
    const response = await app.inject('/api/v1/health/ready');
    expect(response.statusCode).toBe(200);
    expect(response.json().checks.outbox).toMatchObject({ status: 'ok', detail: { failed: 0 } });
  });

  it('fails once too many pending messages are stuck (old, not just queued)', async () => {
    for (let i = 0; i < 21; i++) await outboxRow({ status: 'PENDING', createdAt: new Date(Date.now() - 20 * 60_000) });
    const response = await app.inject('/api/v1/health/ready');
    expect(response.statusCode).toBe(503);
    expect(response.json().checks.outbox).toMatchObject({ status: 'fail', detail: { stuck_pending: 21 } });
  });

  it('only reports, never fails on, an outbox backlog on a staging host (no scheduled jobs there)', async () => {
    for (let i = 0; i < 21; i++) await outboxRow({ status: 'PENDING', createdAt: new Date(Date.now() - 20 * 60_000) });
    const before = process.env.ALLOWED_ORIGIN;
    process.env.ALLOWED_ORIGIN = 'https://staging-app.caked.id';
    try {
      const response = await app.inject('/api/v1/health/ready');
      expect(response.json().checks.outbox).toMatchObject({ status: 'ok', detail: { stuck_pending: 21 } });
    } finally {
      if (before === undefined) delete process.env.ALLOWED_ORIGIN; else process.env.ALLOWED_ORIGIN = before;
    }
  });

  it('does not flag freshly queued pending messages as stuck', async () => {
    for (let i = 0; i < 21; i++) await outboxRow({ status: 'PENDING' });
    const response = await app.inject('/api/v1/health/ready');
    expect(response.json().checks.outbox).toMatchObject({ status: 'ok' });
  });

  // The daily-close check is skipped before 01:00 WIB, so these tests pin the clock to mid-morning WIB instead of depending on when CI runs.
  describe('daily close', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-24T03:00:00Z')); });
    afterEach(() => { vi.useRealTimers(); });

    it('fails when the previous business day never completed its close', async () => {
      await db.insert(dailyCloseRuns).values({ businessDate: previousBusinessDate(businessDate()), status: 'FAILED', trigger: 'SCHEDULE' });
      const response = await app.inject('/api/v1/health/ready');
      expect(response.statusCode).toBe(503);
      expect(response.json().checks.daily_close).toMatchObject({ status: 'fail', detail: { status: 'FAILED' } });
    });

    it('is healthy when the previous business day completed, and when no row exists yet', async () => {
      const completed = await app.inject('/api/v1/health/ready');
      expect(completed.json().checks.daily_close).toMatchObject({ status: 'ok', detail: { status: 'MISSING' } });
      await db.insert(dailyCloseRuns).values({ businessDate: previousBusinessDate(businessDate()), status: 'COMPLETED', trigger: 'SCHEDULE' });
      const response = await app.inject('/api/v1/health/ready');
      expect(response.json().checks.daily_close).toMatchObject({ status: 'ok', detail: { status: 'COMPLETED' } });
    });

    it('does not flag a close that is still legitimately running', async () => {
      await db.insert(dailyCloseRuns).values({ businessDate: previousBusinessDate(businessDate()), status: 'RUNNING', trigger: 'SCHEDULE', startedAt: new Date() });
      const response = await app.inject('/api/v1/health/ready');
      expect(response.json().checks.daily_close).toMatchObject({ status: 'ok' });
    });
  });

  it('never breaks the plain /health/live route used by uptime monitors', async () => {
    expect((await app.inject('/health/live')).statusCode).toBe(200);
  });
});
