import { z } from 'zod';

export const ROLE_CODES = ['OWNER', 'OPS_ADMIN', 'HRD', 'FINANCE_ADMIN', 'DRIVER', 'MERCHANT', 'CUSTOMER', 'REPORT_READER', 'DUTY_PHONE'] as const;
export const PERMISSION_KEYS = [
  'owner.users.manage',
  'reports.daily.read',
  'owner.roles.manage',
  'owner.permissions.manage',
  'owner.audit.read',
  'owner.access.approve',
  'owner.ai_actions.approve',
  'orders.create.own',
  'orders.cancel.own',
  'orders.read.own',
  'orders.read.all',
  'orders.progress.own',
  'orders.cancel.all',
  'orders.correct',
  'settlements.read.own',
  'settlements.read.all',
  'settlements.verify',
  'settlements.submit.own',
  'settlements.claim.own',
  'settlements.adjust',
  'finance.rules.manage',
  'drivers.applications.review',
  'drivers.read.all',
  'drivers.profile.read.own',
  'drivers.status.update.own',
  'drivers.attendance.submit.own',
  'drivers.attendance.read.all',
  'drivers.changes.submit.own',
  'drivers.changes.review',
  'drivers.manage',
  'masterdata.read',
  'masterdata.manage',
  'catalog.manage',
  'notifications.manage',
  'drivers.location.report.own',
  'operations.read',
  'merchant.manage.own',
  'staff.attendance.submit.own',
  'staff.attendance.read.all',
  'payroll.manage',
  'payroll.read.own',
  'payroll.rates.manage',
  'game.manage',
  'vouchers.manage',
  'vouchers.approve',
  'staff.applications.review',
  'staff.duty.operate',
  'settings.tariff.read',
  'settings.system.read',
  'partners.tariff.manage',
  'game.config.manage',
] as const;
export type PermissionKey = typeof PERMISSION_KEYS[number];
export const POLICY_VERSION = 'rbac-mvp-v14';
const GRANTS: Record<Exclude<(typeof ROLE_CODES)[number], 'OWNER'>, PermissionKey[]> = {
  DRIVER: ['orders.create.own', 'orders.read.own', 'orders.progress.own', 'orders.cancel.own', 'settlements.read.own', 'settlements.submit.own', 'settlements.claim.own', 'drivers.profile.read.own', 'drivers.status.update.own', 'drivers.attendance.submit.own', 'drivers.changes.submit.own', 'drivers.location.report.own'],
  OPS_ADMIN: ['orders.read.all', 'orders.cancel.all', 'orders.correct', 'drivers.applications.review', 'drivers.changes.review', 'drivers.manage', 'drivers.read.all', 'drivers.attendance.read.all', 'masterdata.read', 'catalog.manage', 'notifications.manage', 'operations.read', 'game.manage', 'staff.attendance.submit.own', 'payroll.read.own'],
  // Owner, 2 Nov 2026: HRD holds the authority of OPS_ADMIN (and is paid base salary + a commission incentive). Cak Ed, 27 Des 2026:
  // except the Pengaturan menu. OPS_ADMIN opens no general settings at all; HRD keeps Tarif Dan Layanan (settings.tariff.read) but not
  // Tampilan Dan Sistem (settings.system.read). masterdata.read stays with both: it only feeds daily screens (units, areas, catalogue).
  // Same day: OPS_ADMIN sees Master Mitra and Game Balap but no longer changes the mitra and their ongkir (partners.tariff.manage) or the prizes (game.config.manage).
  HRD: ['orders.read.all', 'orders.cancel.all', 'orders.correct', 'drivers.applications.review', 'drivers.changes.review', 'drivers.manage', 'drivers.read.all', 'drivers.attendance.read.all', 'masterdata.read', 'catalog.manage', 'notifications.manage', 'operations.read', 'game.manage', 'staff.attendance.submit.own', 'payroll.read.own', 'staff.applications.review', 'settings.tariff.read', 'partners.tariff.manage', 'game.config.manage'],
  FINANCE_ADMIN: ['orders.read.all', 'settlements.read.all', 'settlements.verify', 'settlements.adjust', 'finance.rules.manage', 'drivers.read.all', 'masterdata.read', 'notifications.manage', 'staff.attendance.read.all', 'payroll.manage', 'vouchers.manage', 'settings.tariff.read', 'settings.system.read'],
  MERCHANT: ['merchant.manage.own'],
  CUSTOMER: ['orders.read.own'],
  // Read-only role for Hermes: the daily report only (Owner decision, 6 Okt 2026).
  REPORT_READER: ['reports.daily.read'],
  // HP Cak Ed (Cak Ed, 23 Des 2026): the shared phone of the Admin OPS on duty. It can do nothing by itself; what it may do comes
  // from the admin who entered their own PIN on it (hr/duty-phone.ts). It therefore never holds settlements.verify.
  DUTY_PHONE: ['staff.duty.operate'],
};
export const REGISTRY = ROLE_CODES.map((code) => ({
  code,
  name: code === 'OWNER' ? 'Super Admin / Owner' : code === 'DUTY_PHONE' ? 'HP Cak Ed' : code.replaceAll('_', ' '),
  permissionKeys: code === 'OWNER' ? [...PERMISSION_KEYS] : GRANTS[code],
}));
const reason = z.string().trim().min(3).max(500);
const uuid = z.string().uuid();
const createUser = z.object({ kind: z.literal('CREATE_USER'), display_name: z.string().trim().min(1).max(120), whatsapp_number: z.string().regex(/^\+[1-9]\d{7,14}$/), email: z.string().trim().toLowerCase().email().max(200), user_type: z.enum(ROLE_CODES), reason }).strict();
const updateUser = z.object({ kind: z.literal('UPDATE_USER'), display_name: z.string().trim().min(1).max(120).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), reason }).strict();
const createRole = z.object({ kind: z.literal('CREATE_ROLE'), code: z.enum(ROLE_CODES), name: z.string().trim().min(1).max(100), reason }).strict();
const updateRole = z.object({ kind: z.literal('UPDATE_ROLE'), name: z.string().trim().min(1).max(100), reason }).strict();
const assignment = z.object({ kind: z.literal('ASSIGN_ROLE'), operation: z.enum(['GRANT', 'REVOKE']), role_id: uuid, scope_type: z.enum(['GLOBAL', 'SELF']), scope_id: uuid.optional(), effective_from: z.string().datetime().optional(), effective_until: z.string().datetime().optional(), reason }).strict();
const revokeSession = z.object({ kind: z.literal('REVOKE_SESSION'), session_id: uuid, reason }).strict();
export const commandSchema = z.discriminatedUnion('kind', [createUser, updateUser, createRole, updateRole, assignment, revokeSession]);
export type Command = z.infer<typeof commandSchema>;
export const decisionSchema = z.object({ reason, evidence_refs: z.array(uuid).min(1).max(10) }).strict();
export const pagingSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), cursor: uuid.optional(), q: z.string().trim().min(1).max(80).optional() }).strict();
export const permissionFor = (command: Command): PermissionKey => command.kind === 'ASSIGN_ROLE' ? 'owner.permissions.manage' : command.kind === 'CREATE_ROLE' || command.kind === 'UPDATE_ROLE' ? 'owner.roles.manage' : 'owner.users.manage';

/** Resource context must be loaded by the service, never copied from a request body. */
export function scopeMatches(assignment: { scopeType: string; scopeId: string | null }, resource: { type: 'GLOBAL' | 'SELF'; ownerId?: string }): boolean {
  if (assignment.scopeType === 'GLOBAL') return assignment.scopeId === null;
  return assignment.scopeType === 'SELF' && resource.type === 'SELF' && !!resource.ownerId && assignment.scopeId === resource.ownerId;
}
