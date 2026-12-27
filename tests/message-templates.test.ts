import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { authHeader, createActor, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Message templates: Owner edits the automatic customer WhatsApp text (Owner, 6 Okt 2026)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-templates-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string };
  let ops: { token: string };

  const call = (method: 'GET' | 'PUT', url: string, token: string, payload?: unknown) =>
    app.inject({
      method, url: '/api/v1' + url,
      headers: { ...authHeader(token), ...(method === 'PUT' ? idem() : {}), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
    });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3031));
    owner = await createActor(resources.db, 'OWNER', 'Owner Template', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Template');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('lists all automatic templates with their default text for the Owner', async () => {
    const res = await call('GET', '/admin/message-templates', owner.token);
    expect(res.statusCode).toBe(200);
    const data = res.json().data as { code: string; body: string }[];
    expect(data.map((item) => item.code).sort()).toEqual([
      'ADMIN_CASH_TRANSFER', 'ADMIN_DRIVER_DOCUMENTS_EXPIRING', 'ADMIN_DRIVER_OFF_7', 'ADMIN_INTERVIEW_RESPONSE', 'ADMIN_MONTHLY_REWARD_CLAIM', 'ADMIN_NEW_CLAIM', 'ADMIN_NEW_DEPOSIT', 'ADMIN_NEW_DRIVER_APPLICATION', 'ADMIN_NEW_REFUND', 'ADMIN_NEW_SUPPORT', 'ADMIN_ORDER_NEEDS_DRIVER', 'ADMIN_OUTLET_APPROVAL', 'ADMIN_OUTLET_SEARCH_LATE', 'ADMIN_RAIN_ANOMALY', 'ADMIN_RAIN_REQUEST', 'ADMIN_ROUTE_CHECK', 'ADMIN_SAME_SPOT', 'ADMIN_SCHEDULED_ORDER_UNASSIGNED', 'CLAIM_PAID', 'CLAIM_REJECTED', 'DEPOSIT_APPROVED', 'DEPOSIT_REJECTED', 'DRIVER_APPROVED', 'DRIVER_DOCUMENT_EXPIRING', 'DRIVER_INTERVIEW_INVITE', 'DRIVER_INTERVIEW_REMINDER', 'DRIVER_ORDER_OFFER', 'DRIVER_OUTLET_CONTACT', 'DRIVER_SCHEDULED_PICKUP', 'INVOICE_SHARE', 'MONTHLY_REWARD_WON', 'ORDER_ASSIGNED', 'ORDER_OUTLET_PRICE_RISE', 'ORDER_OUTLET_SECOND_CHANGE', 'REFUND_APPROVED', 'REFUND_REJECTED', 'STAFF_APPROVED', 'SUPPORT_REPLY',
    ]);
  });

  it('saves an edited text with allowed placeholders and returns it', async () => {
    const body = 'Halo {nama}, pesanan {kode_order} sedang diproses. Lihat invoice Anda di {link}. Terima kasih, {usaha}.';
    const res = await call('PUT', '/admin/message-templates/ORDER_ASSIGNED', owner.token, { body });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ code: 'ORDER_ASSIGNED', body, is_custom: true });
    const again = (await call('GET', '/admin/message-templates', owner.token)).json().data as { code: string; body: string }[];
    expect(again.find((item) => item.code === 'ORDER_ASSIGNED')?.body).toBe(body);
  });

  it('refuses a placeholder that does not exist', async () => {
    const res = await call('PUT', '/admin/message-templates/ORDER_ASSIGNED', owner.token, { body: 'Halo {nama_pelanggan}, ada pesan untuk {kode_order}.' });
    expect(res.statusCode).toBe(422);
  });

  it('is open to the Owner only', async () => {
    const res = await call('PUT', '/admin/message-templates/ORDER_ASSIGNED', ops.token, { body: 'Halo {nama}, pesan untuk {kode_order}.' });
    expect(res.statusCode).toBe(403);
  });
});
