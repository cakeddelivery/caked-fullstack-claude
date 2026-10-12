import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { aiActionProposals, auditLogs } from '../src/db/schema.js';
import { ensureAiAgentDefaults } from '../src/modules/ai/service.js';
import { AI_TOOLS_REQUIRING_APPROVAL, authorizeAiTool, proposeAiAction } from '../src/modules/ai/governance.js';
import { AppError } from '../src/shared/errors.js';
import { authHeader, createActor, idem, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

// Owner decision, 12 Okt 2026: a security audit found the ai_agents registry's allowedTools/allowedRoles were
// seeded metadata with zero code anywhere enforcing them. This builds and proves the enforcement gate ahead of
// any agent being given a genuinely restricted tool, per AGENTS.md §7.4-§7.5.
describe.skipIf(!databaseUrl)('AI action governance gate (AGENTS.md §7.4-§7.5 — built ahead of need)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: { userId: string; token: string };
  let ops: { userId: string; token: string };

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...idem(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    await prepareDatabase(db);
    await ensureAiAgentDefaults(db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3096));
    owner = await createActor(db, 'OWNER', 'Owner AI Governance', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(db, 'OPS_ADMIN', 'Ops AI Governance');
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });
  afterEach(() => { AI_TOOLS_REQUIRING_APPROVAL.delete('orders.get'); });

  it('rejects an unknown agent key', async () => {
    await expect(authorizeAiTool(db, 'NOT_A_REAL_AGENT', 'orders.get')).rejects.toThrow(AppError);
    await expect(authorizeAiTool(db, 'NOT_A_REAL_AGENT', 'orders.get')).rejects.toMatchObject({ code: 'AI_AGENT_UNKNOWN' });
  });

  it('rejects a tool not in that agent\'s own allowedTools (closes the gap the audit found: nothing enforced this before)', async () => {
    // ORDER_AGENT's real allowedTools (src/modules/ai/registry.ts) is ['orders.search', 'orders.get', 'orders.parse-whatsapp'] — never 'dispatch.offer'.
    await expect(authorizeAiTool(db, 'ORDER_AGENT', 'dispatch.offer')).rejects.toMatchObject({ code: 'AI_TOOL_NOT_ALLOWED' });
  });

  it('authorizes a real agent+tool pair from the registry', async () => {
    await expect(authorizeAiTool(db, 'ORDER_AGENT', 'orders.get')).resolves.toBeUndefined();
  });

  it('a tool NOT classified as requiring approval is authorized immediately, recorded APPROVED, and audited with source "ai"', async () => {
    const result = await proposeAiAction(db, {
      agentKey: 'ORDER_AGENT', toolKey: 'orders.get', targetType: 'order', targetId: undefined,
      proposedAction: 'Baca detail order untuk menjawab pertanyaan Customer', dataChange: {}, impact: 'Tidak ada perubahan data', evidence: 'Chat Customer menanyakan status order',
    }, 'test-ai-gov-1');
    expect(result.status).toBe('AUTHORIZED');
    expect(result.proposal.status).toBe('APPROVED');

    const [row] = await db.select().from(aiActionProposals).where(eq(aiActionProposals.id, result.proposal.id));
    expect(row).toMatchObject({ agentKey: 'ORDER_AGENT', toolKey: 'orders.get', status: 'APPROVED' });

    const [audit] = await db.select().from(auditLogs).where(eq(auditLogs.correlationId, 'test-ai-gov-1'));
    expect(audit).toMatchObject({ actorType: 'AI', source: 'ai', action: 'ai.action.proposed' });
  });

  it('a tool classified as requiring approval is recorded PENDING and never auto-executes', async () => {
    // 'orders.get' really is in ORDER_AGENT's allowedTools; classifying it here (test-only, cleaned up in
    // afterEach) as restricted isolates the approval-queue behavior from the allowlist check proven above.
    AI_TOOLS_REQUIRING_APPROVAL.add('orders.get');
    const result = await proposeAiAction(db, {
      agentKey: 'ORDER_AGENT', toolKey: 'orders.get', targetType: 'order', targetId: undefined,
      proposedAction: 'Aksi berisiko tinggi (disimulasikan)', dataChange: { example: true }, impact: 'Simulasi dampak tinggi', evidence: 'Uji gate persetujuan',
    }, 'test-ai-gov-2');
    expect(result.status).toBe('PENDING_APPROVAL');
    expect(result.proposal.status).toBe('PENDING');
    expect(result.proposal.decided_at).toBeNull();
  });

  it('GET /admin/ai-actions and POST /:id/decide require owner.ai_actions.approve (Owner-only), and decide requires elevation', async () => {
    AI_TOOLS_REQUIRING_APPROVAL.add('orders.get');
    const proposed = await proposeAiAction(db, {
      agentKey: 'ORDER_AGENT', toolKey: 'orders.get', targetType: 'order', targetId: undefined,
      proposedAction: 'Aksi berisiko tinggi (disimulasikan, uji rute HTTP)', dataChange: {}, impact: 'Simulasi', evidence: 'Uji rute HTTP',
    }, 'test-ai-gov-route-1');

    expect((await call('GET', '/admin/ai-actions?status=PENDING', ops.token)).statusCode).toBe(403);
    const listed = await call('GET', '/admin/ai-actions?status=PENDING', owner.token);
    expect(listed.statusCode).toBe(200);
    expect(listed.json().data.find((row: { id: string }) => row.id === proposed.proposal.id)).toMatchObject({
      agent_key: 'ORDER_AGENT', tool_key: 'orders.get', target_type: 'order', proposed_action: proposed.proposal.proposed_action, impact: 'Simulasi', evidence: 'Uji rute HTTP', status: 'PENDING',
    });

    expect((await call('POST', '/admin/ai-actions/' + proposed.proposal.id + '/decide', ops.token, { decision: 'APPROVE', note: 'tidak berwenang' })).statusCode).toBe(403);

    const nonElevatedOwner = await createActor(db, 'OWNER', 'Owner AI Governance NonElevated');
    const notElevated = await call('POST', '/admin/ai-actions/' + proposed.proposal.id + '/decide', nonElevatedOwner.token, { decision: 'APPROVE', note: 'belum verifikasi ulang' });
    expect(notElevated.statusCode).toBe(403);
    expect(notElevated.json().error.code).toBe('ELEVATION_REQUIRED');

    const decided = await call('POST', '/admin/ai-actions/' + proposed.proposal.id + '/decide', owner.token, { decision: 'REJECT', note: 'Ditolak lewat rute HTTP' });
    expect(decided.statusCode).toBe(200);
    expect(decided.json().data).toMatchObject({ status: 'REJECTED', decided_by: owner.userId, decision_note: 'Ditolak lewat rute HTTP' });

    const again = await call('POST', '/admin/ai-actions/' + proposed.proposal.id + '/decide', owner.token, { decision: 'APPROVE', note: 'lagi' });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('AI_ACTION_ALREADY_DECIDED');
  });
});
