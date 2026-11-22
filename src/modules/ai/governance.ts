import { and, desc, eq, lt, or } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { aiActionProposals, aiAgents } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeCursor, pageOf, pageOffset } from '../../shared/pagination.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

/**
 * AI action governance gate (AGENTS.md §7.4-§7.5; Owner decision, 12 Okt 2026 — built ahead of need, found as a
 * readiness gap in a security audit: the ai_agents registry's allowedTools/allowedRoles were seeded metadata with
 * no code anywhere enforcing them).
 *
 * Tool keys here that require human approval before they execute, regardless of which agent calls them — matches
 * AGENTS.md §7.4's restricted-action list (transfer money, execute a refund, permanently ban, change
 * tariff/commission/reward/permission, change AI settings, submit a Customer order without confirmation). Empty
 * today: every tool any agent's `allowedTools` (src/modules/ai/registry.ts) currently lists already falls under
 * §7.3's pre-approved list (read/search/draft/reconcile-by-rule/flag actions), confirmed by the same audit. Add an
 * entry the moment a tool this risky is wired up for any agent.
 */
export const AI_TOOLS_REQUIRING_APPROVAL = new Set<string>([]);

/** Every AI tool call must pass this first: the agent must exist, be ACTIVE, and the tool must be in its own
 * allowedTools — the allowlist the registry always had but nothing ever checked. */
export async function authorizeAiTool(store: Database | Transaction, agentKey: string, toolKey: string): Promise<void> {
  const [agent] = await store.select().from(aiAgents).where(eq(aiAgents.agentKey, agentKey));
  if (!agent) throw new AppError(403, 'AI_AGENT_UNKNOWN', 'Agent AI tidak terdaftar.', { agent_key: agentKey });
  if (agent.status !== 'ACTIVE') throw new AppError(403, 'AI_AGENT_INACTIVE', 'Agent AI ini tidak aktif.', { agent_key: agentKey, status: agent.status });
  const tools = agent.allowedTools as string[];
  if (!tools.includes(toolKey)) throw new AppError(403, 'AI_TOOL_NOT_ALLOWED', 'Tool ini tidak diizinkan untuk agent ini.', { agent_key: agentKey, tool_key: toolKey });
}

export type AiActionInput = {
  agentKey: string;
  toolKey: string;
  targetType: string;
  targetId?: string | undefined;
  proposedAction: string;
  dataChange: Record<string, unknown>;
  impact: string;
  evidence: string;
};

const view = (row: typeof aiActionProposals.$inferSelect) => ({
  id: row.id, agent_key: row.agentKey, tool_key: row.toolKey, target_type: row.targetType, target_id: row.targetId,
  proposed_action: row.proposedAction, data_change: row.dataChange, impact: row.impact, evidence: row.evidence,
  status: row.status, decided_by: row.decidedBy, decided_at: row.decidedAt, decision_note: row.decisionNote, created_at: row.createdAt,
});

/** Every AI tool call goes through here before anything else happens. A tool classified as requiring approval
 * (AI_TOOLS_REQUIRING_APPROVAL) never executes directly — it is recorded as PENDING and a human must decide
 * (via decideAiAction below) before any caller may proceed. A tool NOT in that set is allowlist-checked and
 * recorded as already AUTHORIZED, so the caller may execute immediately — either way this is the one place every
 * AI action becomes auditable as source "ai" with the acting agent and tool (AGENTS.md §7.5, §8.3). */
export async function proposeAiAction(db: Database, input: AiActionInput, requestId: string): Promise<{ status: 'AUTHORIZED' | 'PENDING_APPROVAL'; proposal: ReturnType<typeof view> }> {
  return db.transaction(async (tx) => {
    await authorizeAiTool(tx, input.agentKey, input.toolKey);
    const requiresApproval = AI_TOOLS_REQUIRING_APPROVAL.has(input.toolKey);
    const [row] = await tx.insert(aiActionProposals).values({
      agentKey: input.agentKey, toolKey: input.toolKey, targetType: input.targetType, targetId: input.targetId ?? null,
      proposedAction: input.proposedAction, dataChange: input.dataChange, impact: input.impact, evidence: input.evidence,
      status: requiresApproval ? 'PENDING' : 'APPROVED', correlationId: requestId,
      ...(requiresApproval ? {} : { decidedAt: new Date() }),
    }).returning();
    await writeAudit(tx, {
      correlationId: requestId, actorId: null, source: 'ai', action: 'ai.action.proposed', entityType: input.targetType, entityId: input.targetId ?? null,
      after: { agent_key: input.agentKey, tool_key: input.toolKey, proposed_action: input.proposedAction, requires_approval: requiresApproval, impact: input.impact },
      metadata: { agent_key: input.agentKey, tool_key: input.toolKey },
    });
    return { status: requiresApproval ? 'PENDING_APPROVAL' : 'AUTHORIZED', proposal: view(row!) };
  });
}

/** Owner review queue (AGENTS.md §7.5: Target, Proposed action, Data that will change, Impact, Evidence/reason). */
export async function listAiActionProposals(db: Database, principal: Principal, query: { status?: 'PENDING' | 'APPROVED' | 'REJECTED' | undefined; limit: number; cursor?: string | undefined }) {
  await authorize(db, principal.userId, principal.sessionId, 'owner.ai_actions.approve');
  const cursor = decodeCursor(query.cursor);
  const rows = await db.select().from(aiActionProposals)
    .where(and(query.status ? eq(aiActionProposals.status, query.status) : undefined,
      cursor ? or(lt(aiActionProposals.createdAt, new Date(cursor.t)), and(eq(aiActionProposals.createdAt, new Date(cursor.t)), lt(aiActionProposals.id, cursor.id))) : undefined))
    .orderBy(desc(aiActionProposals.createdAt), desc(aiActionProposals.id)).limit(query.limit + 1).offset(pageOffset(query));
  return pageOf(rows.map(view), query.limit, (row) => ({ t: row.created_at.toISOString(), id: row.id }));
}

/** Owner approves or rejects a PENDING proposal (elevated: a fresh Google re-login, same as every other high-impact
 * approval in this codebase). Approving records the decision only — no tool today needs this path at all (see
 * AI_TOOLS_REQUIRING_APPROVAL above), so there is nothing generic to execute yet; when a real restricted tool is
 * wired up, ITS OWN caller is responsible for checking this proposal's status === 'APPROVED' before acting on it,
 * the same propose-then-execute shape this codebase already uses for scheduled/reviewed money movements. */
export async function decideAiAction(db: Database, principal: Principal, proposalId: string, input: { decision: 'APPROVE' | 'REJECT'; note: string }, requestId: string) {
  return db.transaction(async (tx) => {
    const actor = await authorize(tx, principal.userId, principal.sessionId, 'owner.ai_actions.approve', true);
    const [row] = await tx.select().from(aiActionProposals).where(eq(aiActionProposals.id, proposalId)).for('update');
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Proposal tidak ditemukan.');
    if (row.status !== 'PENDING') throw new AppError(409, 'AI_ACTION_ALREADY_DECIDED', 'Proposal ini sudah diputuskan.', { status: row.status });
    const status = input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const [updated] = await tx.update(aiActionProposals).set({ status, decidedBy: actor.user.id, decidedAt: new Date(), decisionNote: input.note }).where(eq(aiActionProposals.id, proposalId)).returning();
    await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'ai.action.decided', entityType: row.targetType, entityId: row.targetId, before: { status: 'PENDING' }, after: { status, note: input.note, agent_key: row.agentKey, tool_key: row.toolKey } });
    return view(updated!);
  });
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
const listQuery = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(), limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.string().max(400).optional(), page: z.coerce.number().int().min(1).max(10_000).optional() }).strict();
const decideSchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: z.string().trim().min(3).max(500) }).strict();

/** Owner-only review queue for AI action proposals (AGENTS.md §7.5). */
export function registerAiGovernanceRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate): void {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });
  app.get('/api/v1/admin/ai-actions', async (request) => paged(request, await listAiActionProposals(db, await authenticate(request), listQuery.parse(request.query))));
  app.post('/api/v1/admin/ai-actions/:id/decide', async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return envelope(request, await decideAiAction(db, await authenticate(request), id, decideSchema.parse(request.body), request.id));
  });
}
