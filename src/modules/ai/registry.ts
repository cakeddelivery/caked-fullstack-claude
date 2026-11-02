import { z } from 'zod';

/**
 * Canonical AI agent registry (AI_AGENTS.md §4.1, §4.2).
 *
 * This is the source of truth for the eight core Hermes agents: their identity,
 * allowed roles/scope, allowed tool set, risk policy, timeout/retry policy, and
 * owner. `scripts/seed.ts` inserts these rows idempotently into `ai_agents`;
 * no runtime code mutates them (agent version must never change silently
 * mid-run — AI_AGENTS.md §4.2).
 */

export const AI_AGENT_KEYS = [
  'ORDER_AGENT',
  'DISPATCH_AGENT',
  'OPERATIONS_AGENT',
  'DRIVER_AGENT',
  'CUSTOMER_AGENT',
  'FINANCE_AGENT',
  'FRAUD_AGENT',
  'REPORT_AGENT',
  'DEVELOPER_AGENT',
] as const;

export type AiAgentKey = (typeof AI_AGENT_KEYS)[number];

type AgentDefinition = {
  key: AiAgentKey;
  displayName: string;
  version: string;
  policyVersion: string;
  allowedTools: string[];
  allowedRoles: string[];
  scope: string;
  riskPolicy: string;
  timeoutMs: number;
  maxRetries: number;
  owner: string;
  status: 'ACTIVE' | 'INACTIVE' | 'DEPRECATED';
};

export const POLICY_VERSION = 'v1.0';

/**
 * The nine registered agents: eight in-runtime core agents (AI_AGENTS.md §4.1)
 * plus DEVELOPER_AGENT, which operates outside the runtime (documentation-only).
 * Fokus/Read scope/Draft scope/Approval boundary map one-to-one onto
 * scope + allowedTools + riskPolicy.
 */
export const AI_AGENT_REGISTRY: AgentDefinition[] = [
  {
    key: 'ORDER_AGENT',
    displayName: 'Order Agent',
    version: '1.0.0',
    policyVersion: POLICY_VERSION,
    allowedTools: ['orders.search', 'orders.get', 'orders.parse-whatsapp'],
    allowedRoles: ['CUSTOMER', 'OPS_ADMIN', 'HRD'],
    scope: 'Order, catalog, address sesuai actor',
    riskPolicy: 'Tidak submit Customer order; submit tetap wajib oleh actor resmi',
    timeoutMs: 10000,
    maxRetries: 2,
    owner: 'Cak Ed',
    status: 'ACTIVE',
  },
  {
    key: 'DISPATCH_AGENT',
    displayName: 'Dispatch Agent',
    version: '1.0.0',
    policyVersion: POLICY_VERSION,
    allowedTools: ['drivers.status', 'drivers.find-eligible', 'dispatch.offer', 'dispatch.reassign'],
    allowedRoles: ['OPS_ADMIN', 'HRD'],
    scope: 'Order operational, Driver status',
    riskPolicy: 'Assignment override atau action berisiko wajib approval',
    timeoutMs: 10000,
    maxRetries: 2,
    owner: 'Cak Ed',
    status: 'ACTIVE',
  },
  {
    key: 'OPERATIONS_AGENT',
    displayName: 'Operations Agent',
    version: '1.0.0',
    policyVersion: POLICY_VERSION,
    allowedTools: ['orders.search', 'orders.get', 'drivers.status', 'incidents.create'],
    allowedRoles: ['OPS_ADMIN', 'HRD'],
    scope: 'Operational dashboard dan event',
    riskPolicy: 'Cancellation, override, atau exception wajib sesuai policy + approval',
    timeoutMs: 10000,
    maxRetries: 2,
    owner: 'Cak Ed',
    status: 'ACTIVE',
  },
  {
    key: 'DRIVER_AGENT',
    displayName: 'Driver Agent',
    version: '1.0.0',
    policyVersion: POLICY_VERSION,
    allowedTools: ['orders.get'],
    allowedRoles: ['DRIVER'],
    scope: 'Own order, own status, SOP',
    riskPolicy: 'Tidak mengubah progress dari GPS otomatis',
    timeoutMs: 10000,
    maxRetries: 2,
    owner: 'Cak Ed',
    status: 'ACTIVE',
  },
  {
    key: 'CUSTOMER_AGENT',
    displayName: 'Customer Agent',
    version: '1.0.0',
    policyVersion: POLICY_VERSION,
    allowedTools: ['orders.search', 'orders.get', 'customer.create-order-draft'],
    allowedRoles: ['CUSTOMER'],
    scope: 'Public catalog dan own Customer scope',
    riskPolicy: 'Customer wajib submit official order',
    timeoutMs: 10000,
    maxRetries: 2,
    owner: 'Cak Ed',
    status: 'ACTIVE',
  },
  {
    key: 'FINANCE_AGENT',
    displayName: 'Finance Agent',
    version: '1.0.0',
    policyVersion: POLICY_VERSION,
    allowedTools: ['finance.summary', 'finance.create-settlement-draft', 'finance.reconcile'],
    allowedRoles: ['FINANCE_ADMIN'],
    scope: 'Finance scope sesuai role',
    riskPolicy: 'Refund, money movement, correction, approval wajib approval',
    timeoutMs: 15000,
    maxRetries: 2,
    owner: 'Cak Ed',
    status: 'ACTIVE',
  },
  {
    key: 'FRAUD_AGENT',
    displayName: 'Fraud Agent',
    version: '1.0.0',
    policyVersion: POLICY_VERSION,
    allowedTools: ['orders.get', 'fraud.flag'],
    allowedRoles: ['OPS_ADMIN', 'HRD'],
    scope: 'Minimum data yang diperlukan policy',
    riskPolicy: 'Permanent ban atau policy change wajib approval',
    timeoutMs: 10000,
    maxRetries: 2,
    owner: 'Cak Ed',
    status: 'ACTIVE',
  },
  {
    key: 'REPORT_AGENT',
    displayName: 'Report Agent',
    version: '1.0.0',
    policyVersion: POLICY_VERSION,
    allowedTools: ['reports.generate'],
    allowedRoles: ['OWNER', 'REPORT_READER', 'OPS_ADMIN', 'HRD', 'FINANCE_ADMIN'],
    scope: 'Aggregate / authorized reporting scope',
    riskPolicy: 'Tidak mengubah source data',
    timeoutMs: 15000,
    maxRetries: 2,
    owner: 'Cak Ed',
    status: 'ACTIVE',
  },
  {
    key: 'DEVELOPER_AGENT',
    displayName: 'Developer Agent',
    version: '1.0.0',
    policyVersion: POLICY_VERSION,
    // Operates OUTSIDE the Cak Ed runtime (like the Dev Orchestrator): no runtime
    // tools or roles. Listed here purely as documentation of the agent's scope.
    allowedTools: [],
    allowedRoles: [],
    scope: 'Maintenance kode & deploy: CI/CD, build, debug, baca log aplikasi (di luar runtime aplikasi)',
    riskPolicy: 'Tidak beroperasi di dalam runtime; tidak punya akses data/API aplikasi',
    timeoutMs: 0,
    maxRetries: 0,
    owner: 'Cak Ed',
    status: 'ACTIVE',
  },
];

/** Zod guard to keep the registry shape honest at type level. */
export const aiAgentRegistrySchema = z.array(
  z.object({
    key: z.enum(AI_AGENT_KEYS),
    displayName: z.string().min(1),
    version: z.string().min(1),
    policyVersion: z.string().min(1),
    allowedTools: z.array(z.string()),
    allowedRoles: z.array(z.string()),
    scope: z.string().min(1),
    riskPolicy: z.string().min(1),
    timeoutMs: z.number().int().nonnegative(),
    maxRetries: z.number().int().nonnegative(),
    owner: z.string().min(1),
    status: z.enum(['ACTIVE', 'INACTIVE', 'DEPRECATED']),
  }),
);
