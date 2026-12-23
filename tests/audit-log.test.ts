import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { auditLogs } from '../src/db/schema.js';
import { maskSecrets } from '../src/modules/audit/service.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe('Audit log masking', () => {
  it('masks secret-looking keys at any depth and leaves ordinary fields alone', () => {
    const masked = maskSecrets({ name: 'Budi', reason_code: 'X1', password_hash: 'abc', nested: { api_key: 'k', list: [{ otp: '123456', amount: 5000 }, { pin: '1', shipping_fee: 2000 }] }, token: 't' }) as Record<string, unknown>;
    expect(masked).toEqual({ name: 'Budi', reason_code: 'X1', password_hash: '••••••', nested: { api_key: '••••••', list: [{ otp: '••••••', amount: 5000 }, { pin: '••••••', shipping_fee: 2000 }] }, token: '••••••' });
  });
});

describe.skipIf(!databaseUrl)('Audit log viewer', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-audit-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { token: string; userId: string };
  let ops: { token: string };
  const marker = 'test.audit.' + randomUUID().slice(0, 8);
  const entityId = randomUUID();
  const get = (url: string, token: string) => app.inject({ method: 'GET', url: '/api/v1/admin/audit-logs' + url, headers: authHeader(token) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3097));
    owner = await createActor(resources.db, 'OWNER', 'Owner Audit');
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Audit');
    for (let index = 0; index < 3; index += 1) {
      await resources.db.insert(auditLogs).values({ actorType: 'USER', actorId: owner.userId, source: 'human', action: marker, entityType: 'test_entity', entityId, beforeData: { amount: 1000, password: 'rahasia' }, afterData: { amount: 2000 + index, api_key: 'k' }, metadata: { ip: '1.2.3.4' }, correlationId: 'corr-' + index });
    }
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('is for the Owner only', async () => {
    expect((await get('', ops.token)).statusCode).toBe(403);
    expect((await get('/facets', ops.token)).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/audit-logs' })).statusCode).toBe(401);
  });

  it('filters, pages by cursor and names the actor', async () => {
    const first = await get('?action=' + marker + '&limit=2', owner.token);
    expect(first.statusCode).toBe(200);
    const body = first.json() as { data: { id: string; actor_name: string; action: string }[]; meta: { page: { has_more: boolean; next_cursor: string | null } } };
    expect(body.data).toHaveLength(2);
    expect(body.data[0]?.actor_name).toBe('Owner Audit');
    expect(body.meta.page.has_more).toBe(true);
    const second = (await get('?action=' + marker + '&limit=2&cursor=' + encodeURIComponent(body.meta.page.next_cursor!), owner.token)).json() as { data: { id: string }[]; meta: { page: { has_more: boolean } } };
    expect(second.data).toHaveLength(1);
    expect(second.meta.page.has_more).toBe(false);
    expect(new Set([...body.data, ...second.data].map((item) => item.id)).size).toBe(3);
    expect(((await get('?action=' + marker + '&q=' + entityId, owner.token)).json() as { data: unknown[] }).data).toHaveLength(3);
    expect(((await get('?action=' + marker + '&from=2020-01-01&to=2020-01-02', owner.token)).json() as { data: unknown[] }).data).toHaveLength(0);
    expect(((await get('?action=' + marker + '&entity_type=other', owner.token)).json() as { data: unknown[] }).data).toHaveLength(0);
  });

  it('finds an action whose name has an underscore, and matches the underscore literally', async () => {
    const prefix = 'test.underscore.' + randomUUID().slice(0, 8);
    const action = prefix + '.reuse_detected';
    for (const name of [action, prefix + '.reuseXdetected']) await resources.db.insert(auditLogs).values({ actorType: 'USER', actorId: owner.userId, source: 'human', action: name, entityType: 'test_entity', correlationId: randomUUID() });
    const found = (await get('?action=' + action, owner.token)).json() as { data: { action: string }[] };
    expect(found.data.map((item) => item.action)).toEqual([action]);
  });

  it('shows one row with secrets masked, and records that it was opened', async () => {
    const list = (await get('?action=' + marker + '&limit=1', owner.token)).json() as { data: { id: string }[] };
    const detail = await get('/' + list.data[0]!.id, owner.token);
    expect(detail.statusCode).toBe(200);
    const data = (detail.json() as { data: { before: Record<string, unknown>; after: Record<string, unknown> } }).data;
    expect(data.before).toEqual({ amount: 1000, password: '••••••' });
    expect(data.after.api_key).toBe('••••••');
    const viewed = (await get('?action=audit.view&limit=5', owner.token)).json() as { data: { entity_id: string }[] };
    expect(viewed.data.some((item) => item.entity_id === list.data[0]!.id)).toBe(true);
    expect((await get('/' + randomUUID(), owner.token)).statusCode).toBe(404);
    expect((await get('/facets', owner.token)).json()).toMatchObject({ data: { actions: expect.arrayContaining([marker]) } });
  });
});
