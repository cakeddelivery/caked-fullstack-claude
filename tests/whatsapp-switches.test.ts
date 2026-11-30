import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, auditLogs, notificationOutbox } from '../src/db/schema.js';
import { enqueueMessage } from '../src/modules/notifications/outbox.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();
const RUN = String(Date.now());
describe.skipIf(!databaseUrl)('Owner switches for WhatsApp notification kinds', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-wa-switch-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  const call = (method: 'GET' | 'PUT' | 'POST', token: string, payload?: unknown, path = '') => app.inject({ method, url: '/api/v1/admin/settings/whatsapp-notifications' + path, headers: { ...authHeader(token), 'content-type': 'application/json' }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const queue = (kind: string, key: string, channel: 'WHATSAPP' | 'PUSH' = 'WHATSAPP') => enqueueMessage(resources.db, { kind, recipient: channel === 'PUSH' ? 'user:00000000-0000-0000-0000-000000000001' : '+6281200000001', channel, body: channel === 'PUSH' ? '{}' : 'halo', dedupeKey: key + ':' + RUN });

  beforeAll(async () => { await prepareDatabase(resources.db); await resources.db.delete(appSettings).where(eq(appSettings.key, 'whatsapp_notification_switches')); app = await buildApp(testConfig(databaseUrl!, storageDir, 3017)); });
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('is Owner only', async () => {
    const ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops WA', { type: 'GLOBAL' }, { elevated: true });
    expect((await call('GET', ops.token)).statusCode).toBe(403);
    expect((await call('PUT', ops.token, { changes: [{ kind: 'DAILY_REPORT', enabled: false }] })).statusCode).toBe(403);
  });

  it('does not queue a switched-off kind, keeps push and security notices, drops waiting rows, and audits', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner WA', { type: 'GLOBAL' }, { elevated: true });
    expect(await queue('DAILY_REPORT', 'wa-sw-1')).toBe(true);
    const off = await call('PUT', owner.token, { changes: [{ kind: 'DAILY_REPORT', enabled: false }, { kind: 'STEP_UP_PIN_LOCKED', enabled: false }, { kind: 'HEALTH', enabled: false }] });
    expect(off.statusCode).toBe(200);
    const items = off.json().data.items as { kind: string; enabled: boolean; locked: boolean }[];
    expect(items.find((item) => item.kind === 'DAILY_REPORT')!.enabled).toBe(false);
    expect(items.find((item) => item.kind === 'STEP_UP_PIN_LOCKED')).toMatchObject({ enabled: true, locked: true });
    // The row that was waiting is dropped; a new one is never created.
    expect((await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, 'wa-sw-1:' + RUN)))[0]).toMatchObject({ status: 'EXPIRED', body: '' });
    expect(await queue('DAILY_REPORT', 'wa-sw-2')).toBe(false);
    expect(await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, 'wa-sw-2:' + RUN))).toHaveLength(0);
    // Push is never blocked, a locked security notice still goes out, health alerts follow their group switch.
    expect(await queue('DAILY_REPORT', 'wa-sw-3', 'PUSH')).toBe(true);
    expect(await queue('STEP_UP_PIN_LOCKED', 'wa-sw-4')).toBe(true);
    expect(await queue('HEALTH_ALERT', 'wa-sw-5')).toBe(false);
    expect(await queue('MONITOR_ALERT', 'wa-sw-6')).toBe(true);
    expect((await resources.db.select().from(auditLogs).where(eq(auditLogs.action, 'settings.whatsapp_notifications.updated'))).length).toBeGreaterThan(0);

    const on = await call('PUT', owner.token, { changes: [{ kind: 'DAILY_REPORT', enabled: true }, { kind: 'HEALTH', enabled: true }] });
    expect(on.json().data.items.find((item: { kind: string }) => item.kind === 'DAILY_REPORT').enabled).toBe(true);
    expect(await queue('DAILY_REPORT', 'wa-sw-7')).toBe(true);
  });

  it('clears the waiting and failed backlog but keeps security notices', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner WA 2', { type: 'GLOBAL' }, { elevated: true });
    await queue('ADMIN_NEW_DEPOSIT', 'wa-bl-1');
    await queue('STEP_UP_PIN_LOCKED', 'wa-bl-2');
    await resources.db.update(notificationOutbox).set({ status: 'FAILED' }).where(eq(notificationOutbox.dedupeKey, 'wa-bl-1:' + RUN));
    const cleared = await call('POST', owner.token, {}, '/clear-backlog');
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().data.cleared).toBeGreaterThan(0);
    expect((await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, 'wa-bl-1:' + RUN)))[0]!.status).toBe('EXPIRED');
    expect((await resources.db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, 'wa-bl-2:' + RUN)))[0]!.status).toBe('PENDING');
  });
});
