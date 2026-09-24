import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FinanceAdvisorError, type FinanceAdvisor } from '../src/adapters/finance-advisor.js';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Advisor AI: permission and availability', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let ops: { token: string };
  let owner: { token: string };

  const call = (app: Awaited<ReturnType<typeof buildApp>>, token: string, question: string) =>
    app.inject({ method: 'POST', url: '/api/v1/admin/reports/advisor', headers: { ...authHeader(token), 'content-type': 'application/json' }, payload: JSON.stringify({ question }) });

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Advisor');
    owner = await createActor(resources.db, 'OWNER', 'Owner Advisor');
  });
  afterAll(async () => {
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('reports unavailable (not a crash) when no AI key is configured', async () => {
    const app = await buildApp(testConfig(databaseUrl!, storageDir, 3023), { financeAdvisor: null });
    try {
      const response = await call(app, owner.token, 'Bagaimana kesehatan bisnis bulan ini?');
      expect(response.statusCode).toBe(409);
      expect(response.json().error.code).toBe('ADVISOR_UNAVAILABLE');
    } finally { await app.close(); }
  });

  it('enforces settlements.read.all and calls the advisor with a financial snapshot, without touching the real Anthropic API', async () => {
    let receivedSnapshot: unknown = null;
    const stub: FinanceAdvisor = { async ask(question, snapshot) { receivedSnapshot = snapshot; return 'Jawaban uji untuk: ' + question; } };
    const app = await buildApp(testConfig(databaseUrl!, storageDir, 3024), { financeAdvisor: stub });
    try {
      expect((await call(app, ops.token, 'Kenapa biaya naik?')).statusCode).toBe(403);
      const response = await call(app, owner.token, 'Kenapa biaya naik?');
      expect(response.statusCode).toBe(200);
      expect(response.json().data.answer).toBe('Jawaban uji untuk: Kenapa biaya naik?');
      expect(receivedSnapshot).toMatchObject({ current_month: expect.any(Object), cash_balance: expect.any(Number), negative_balance_drivers: expect.any(Array), top_operating_expenses_this_month: expect.any(Array) });
    } finally { await app.close(); }
  });

  it('turns a provider failure into a friendly error, not a bare 500', async () => {
    const failing: FinanceAdvisor = { async ask() { throw new FinanceAdvisorError('PROVIDER_ERROR', 'Advisor AI menolak permintaan (401).'); } };
    const app = await buildApp(testConfig(databaseUrl!, storageDir, 3026), { financeAdvisor: failing });
    try {
      const response = await call(app, owner.token, 'Bagaimana kesehatan bisnis bulan ini?');
      expect(response.statusCode).toBe(502);
      expect(response.json().error.code).toBe('ADVISOR_FAILED');
      expect(response.json().error.message).not.toMatch(/internal/i);
    } finally { await app.close(); }
  });
});
