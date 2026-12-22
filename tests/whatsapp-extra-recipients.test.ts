import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, like } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { appSettings, auditLogs, notificationOutbox } from '../src/db/schema.js';
import { queueAdminNotice } from '../src/modules/notifications/triggers.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();
const RUN = String(Date.now());
describe.skipIf(!databaseUrl)('Extra WhatsApp recipients for admin notices', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-wa-extra-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  const call = (method: 'GET' | 'PUT', token: string, payload?: unknown) => app.inject({ method, url: '/api/v1/admin/settings/whatsapp-recipients', headers: { ...authHeader(token), 'content-type': 'application/json' }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const notice = (template: 'ADMIN_NEW_DEPOSIT' | 'ADMIN_NEW_CLAIM', key: string) => queueAdminNotice(resources.db, { permission: 'settlements.verify', template, pushTitle: 't', pushBody: 'b', path: '/keuangan', dedupeKey: key + ':' + RUN, entityType: 'driver_deposit', entityId: '00000000-0000-0000-0000-000000000001', values: { nama: 'Driver Uji', nomor: 'TU-1', nominal: 'Rp 10.000' } });
  const rowsFor = (key: string) => resources.db.select().from(notificationOutbox).where(like(notificationOutbox.dedupeKey, key + ':' + RUN + ':extra:%'));

  beforeAll(async () => { await prepareDatabase(resources.db); await resources.db.delete(appSettings).where(eq(appSettings.key, 'whatsapp_extra_recipients')); app = await buildApp(testConfig(databaseUrl!, storageDir, 3018)); });
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('is Owner only', async () => {
    const ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Extra', { type: 'GLOBAL' }, { elevated: true });
    expect((await call('GET', ops.token)).statusCode).toBe(403);
    expect((await call('PUT', ops.token, { recipients: [] })).statusCode).toBe(403);
  });

  it('validates numbers and kinds, stores the list, and audits', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Extra', { type: 'GLOBAL' }, { elevated: true });
    expect((await call('PUT', owner.token, { recipients: [{ name: 'X', phone: 'abc', kinds: [] }] })).statusCode).toBe(400);
    expect((await call('PUT', owner.token, { recipients: [{ name: 'X', phone: '081200000001', kinds: ['DAILY_REPORT'] }] })).statusCode).toBe(400);
    expect((await call('PUT', owner.token, { recipients: [{ name: 'A', phone: '081200000001', kinds: [] }, { name: 'B', phone: '+6281200000001', kinds: [] }] })).statusCode).toBe(422);
    const saved = await call('PUT', owner.token, { recipients: [{ name: 'Cak Ed', phone: '081200000001', kinds: ['ADMIN_NEW_DEPOSIT'] }] });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data.recipients).toEqual([expect.objectContaining({ name: 'Cak Ed', phone: '+6281200000001', kinds: ['ADMIN_NEW_DEPOSIT'] })]);
    expect((await call('GET', owner.token)).json().data.kinds.map((item: { kind: string }) => item.kind)).toEqual(expect.arrayContaining(['ADMIN_NEW_DEPOSIT', 'ADMIN_NEW_CLAIM', 'ADMIN_NEW_REFUND']));
    expect((await resources.db.select().from(auditLogs).where(eq(auditLogs.action, 'settings.whatsapp_recipients.updated'))).length).toBeGreaterThan(0);
  });

  it('sends only the chosen kinds to the extra number, and follows the Owner switch', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Extra 2', { type: 'GLOBAL' }, { elevated: true });
    const saved = await call('PUT', owner.token, { recipients: [{ name: 'Cak Ed', phone: '081200000002', kinds: ['ADMIN_NEW_DEPOSIT'] }] });
    expect(saved.statusCode).toBe(200);
    await notice('ADMIN_NEW_DEPOSIT', 'x-dep');
    await notice('ADMIN_NEW_CLAIM', 'x-claim');
    const dep = await rowsFor('x-dep');
    expect(dep).toHaveLength(1);
    expect(dep[0]).toMatchObject({ recipient: '+6281200000002', channel: 'WHATSAPP', kind: 'ADMIN_NEW_DEPOSIT' });
    expect(dep[0]!.body).toContain('TU-1');
    expect(await rowsFor('x-claim')).toHaveLength(0);
    // Repeating the same notice does not message the number twice.
    await notice('ADMIN_NEW_DEPOSIT', 'x-dep');
    expect(await rowsFor('x-dep')).toHaveLength(1);
    // A kind the Owner switched off is not sent to anyone, extra numbers included.
    await resources.db.insert(appSettings).values({ key: 'whatsapp_notification_switches', value: { disabled: ['ADMIN_NEW_DEPOSIT'] } }).onConflictDoUpdate({ target: appSettings.key, set: { value: { disabled: ['ADMIN_NEW_DEPOSIT'] } } });
    await notice('ADMIN_NEW_DEPOSIT', 'x-off');
    expect(await rowsFor('x-off')).toHaveLength(0);
    await resources.db.delete(appSettings).where(eq(appSettings.key, 'whatsapp_notification_switches'));
  });
});
