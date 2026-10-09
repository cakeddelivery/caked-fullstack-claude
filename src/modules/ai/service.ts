import { eq } from 'drizzle-orm';
import type { Database, Transaction } from '../../db/client.js';
import { aiAgents } from '../../db/schema.js';
import { AI_AGENT_REGISTRY } from './registry.js';

type Store = Database | Transaction;

/**
 * Idempotent seeding of the AI agent registry (AI_AGENTS.md §4.2).
 *
 * The registry is canonical and immutable at runtime: an existing row is never
 * overwritten by a newer default, because a silent version bump would violate
 * "agent version must never change silently mid-run" (AI_AGENTS.md §4.2). If an
 * agent definition changes, the migration/seed owner updates the row explicitly.
 */
export async function ensureAiAgentDefaults(store: Store): Promise<void> {
  for (const agent of AI_AGENT_REGISTRY) {
    const [existing] = await store
      .select({ id: aiAgents.id, agentKey: aiAgents.agentKey })
      .from(aiAgents)
      .where(eq(aiAgents.agentKey, agent.key));

    if (existing) continue;

    await store.insert(aiAgents).values({
      agentKey: agent.key,
      displayName: agent.displayName,
      version: agent.version,
      policyVersion: agent.policyVersion,
      allowedTools: agent.allowedTools,
      allowedRoles: agent.allowedRoles,
      scope: agent.scope,
      riskPolicy: agent.riskPolicy,
      timeoutMs: agent.timeoutMs,
      maxRetries: agent.maxRetries,
      owner: agent.owner,
      status: agent.status,
    });
  }
}
