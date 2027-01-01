import { sql } from 'drizzle-orm';
import { boolean, check, date, doublePrecision, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { OrderPartiesSnapshot } from '../modules/orders/parties.js';
import type { Geometry as RegionGeometry } from '../modules/regionmap/geo.js';

const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const timestamps = () => ({ createdAt: time('created_at').notNull().defaultNow(), updatedAt: time('updated_at').notNull().defaultNow(), deletedAt: time('deleted_at') });

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(), userType: text('user_type').notNull(), displayName: text('display_name').notNull(),
  whatsappNumber: text('whatsapp_number').notNull(), email: text('email'), status: text('status').notNull().default('ACTIVE'), permissionsVersion: uuid('permissions_version').notNull().defaultRandom(), lastLoginAt: time('last_login_at'), ...timestamps(),
}, (t) => [
  uniqueIndex('users_whatsapp_active_unique').on(t.whatsappNumber).where(sql`${t.deletedAt} is null`),
  // Substring search (admin global search, driver list "q"): a leading wildcard ilike('%term%') can never use a
  // plain btree index, so without pg_trgm it's a full table scan — Owner audit 12 Okt 2026.
  index('users_display_name_trgm_index').using('gin', t.displayName.op('gin_trgm_ops')),
  index('users_whatsapp_trgm_index').using('gin', t.whatsappNumber.op('gin_trgm_ops')),
]);
export const customers = pgTable('customers', {
  id: uuid('id').primaryKey().defaultRandom(), userId: uuid('user_id').references(() => users.id), whatsappNumber: text('whatsapp_number').notNull(),
  name: text('name').notNull(), status: text('status').notNull().default('ACTIVE'), guestSince: time('guest_since'), accountConvertedAt: time('account_converted_at'),
  // Filled by the WhatsApp sign-up form (Owner, 25 Okt 2026); null for guests created by driver orders.
  address: text('address'), regionName: text('region_name'), ...timestamps(),
}, (t) => [
  uniqueIndex('customers_whatsapp_active_unique').on(t.whatsappNumber).where(sql`${t.deletedAt} is null`),
  uniqueIndex('customers_user_unique').on(t.userId),
  index('customers_name_trgm_index').using('gin', t.name.op('gin_trgm_ops')),
  index('customers_whatsapp_trgm_index').using('gin', t.whatsappNumber.op('gin_trgm_ops')),
]);
// Up to three saved delivery addresses per customer (Owner, 11 Nov 2026), picked at checkout. One row per slot; the label is a fixed set.
export const customerAddresses = pgTable('customer_addresses', {
  id: uuid('id').primaryKey().defaultRandom(), customerId: uuid('customer_id').notNull().references(() => customers.id), slot: integer('slot').notNull(),
  label: text('label').notNull(), address: text('address').notNull(), regionName: text('region_name').notNull(),
  latitude: numeric('latitude', { precision: 9, scale: 6 }), longitude: numeric('longitude', { precision: 9, scale: 6 }), ...timestamps(),
}, (t) => [uniqueIndex('customer_addresses_slot_unique').on(t.customerId, t.slot).where(sql`${t.deletedAt} is null`), check('customer_addresses_slot_range', sql`${t.slot} between 1 and 3`), check('customer_addresses_label', sql`${t.label} in ('RUMAH', 'KANTOR', 'SEKOLAH', 'LAINNYA')`)]);
export const roles = pgTable('roles', { id: uuid('id').primaryKey().defaultRandom(), code: text('code').notNull().unique(), name: text('name').notNull(), status: text('status').notNull().default('ACTIVE'), ...timestamps() });
export const permissions = pgTable('permissions', { id: uuid('id').primaryKey().defaultRandom(), code: text('code').notNull().unique(), resource: text('resource').notNull(), action: text('action').notNull(), scope: text('scope').notNull() });
export const rolePermissions = pgTable('role_permissions', { roleId: uuid('role_id').notNull().references(() => roles.id), permissionId: uuid('permission_id').notNull().references(() => permissions.id) }, (t) => [primaryKey({ columns: [t.roleId, t.permissionId] })]);
export const userRoles = pgTable('user_roles', { id: uuid('id').primaryKey().defaultRandom(), userId: uuid('user_id').notNull().references(() => users.id), roleId: uuid('role_id').notNull().references(() => roles.id), scopeType: text('scope_type').notNull(), scopeId: uuid('scope_id'), status: text('status').notNull().default('ACTIVE'), assignedBy: uuid('assigned_by').references(() => users.id), reason: text('reason'), effectiveFrom: time('effective_from').notNull().defaultNow(), effectiveUntil: time('effective_until'), revokedAt: time('revoked_at'), ...timestamps() }, (t) => [uniqueIndex('user_roles_active_unique').on(t.userId, t.roleId, t.scopeType, sql`coalesce(${t.scopeId}, '00000000-0000-0000-0000-000000000000'::uuid)`).where(sql`${t.deletedAt} is null`)]);
export const devices = pgTable('devices', { id: uuid('id').primaryKey().defaultRandom(), userId: uuid('user_id').references(() => users.id), customerId: uuid('customer_id').references(() => customers.id), name: text('name').notNull(), platform: text('platform').notNull(), issuedAt: time('issued_at').notNull().defaultNow(), lastSeenAt: time('last_seen_at').notNull().defaultNow(), revokedAt: time('revoked_at') }, (t) => [check('device_has_identity', sql`${t.userId} is not null or ${t.customerId} is not null`)]);
export const sessions = pgTable('sessions', { id: uuid('id').primaryKey().defaultRandom(), verificationLevel: text('verification_level').notNull().default('BASIC'), elevatedUntil: time('elevated_until'), userId: uuid('user_id').references(() => users.id), customerId: uuid('customer_id').references(() => customers.id), deviceId: uuid('device_id').notNull().references(() => devices.id), tokenHash: text('token_hash').notNull().unique(), kind: text('kind').notNull(), issuedAt: time('issued_at').notNull().defaultNow(), expiresAt: time('expires_at').notNull(), revokedAt: time('revoked_at'), lastSeenAt: time('last_seen_at').notNull().defaultNow(),
  // Persistent login (M13): an httpOnly refresh cookie renews the short-lived access token. Only hashes are stored; the previous hash allows a short grace for concurrent tabs.
  refreshHash: text('refresh_hash').unique(), prevRefreshHash: text('prev_refresh_hash'), refreshRotatedAt: time('refresh_rotated_at'), refreshExpiresAt: time('refresh_expires_at'), refreshAbsoluteExpiresAt: time('refresh_absolute_expires_at'),
  // 'CUSTOMER' = signed in on the customer host by someone who also holds partner-portal roles: the session only ever carries the CUSTOMER role.
  roleScope: text('role_scope') }, (t) => [index('sessions_user_index').on(t.userId), check('session_identity_kind', sql`(${t.kind} = 'ACCOUNT' and ${t.userId} is not null) or (${t.kind} = 'GUEST' and ${t.userId} is null and ${t.customerId} is not null)`)]);
export const otpChallenges = pgTable('otp_challenges', { id: uuid('id').primaryKey(), whatsappNumber: text('whatsapp_number').notNull(), purpose: text('purpose').notNull(), codeHash: text('code_hash').notNull(), attempts: integer('attempts').notNull().default(0), maxAttempts: integer('max_attempts').notNull().default(5), deliveryStatus: text('delivery_status').notNull().default('PENDING'), issuedAt: time('issued_at').notNull().defaultNow(), expiresAt: time('expires_at').notNull(), consumedAt: time('consumed_at') }, (t) => [index('otp_identity_issued_index').on(t.whatsappNumber, t.issuedAt), check('otp_attempt_bounds', sql`${t.attempts} >= 0 and ${t.attempts} <= ${t.maxAttempts}`)]);
// Email OTP (mandatory login for Admin/Driver once WhatsApp became unreliable): same shape as otpChallenges, keyed by email instead. Never auto-creates a user — only for accounts an admin already created.
export const emailOtpChallenges = pgTable('email_otp_challenges', { id: uuid('id').primaryKey(), email: text('email').notNull(), purpose: text('purpose').notNull(), codeHash: text('code_hash').notNull(), attempts: integer('attempts').notNull().default(0), maxAttempts: integer('max_attempts').notNull().default(5), deliveryStatus: text('delivery_status').notNull().default('PENDING'), issuedAt: time('issued_at').notNull().defaultNow(), expiresAt: time('expires_at').notNull(), consumedAt: time('consumed_at') }, (t) => [index('email_otp_identity_issued_index').on(t.email, t.issuedAt), check('email_otp_attempt_bounds', sql`${t.attempts} >= 0 and ${t.attempts} <= ${t.maxAttempts}`)]);
/** Login WhatsApp terbalik (Cak Ed, 1 Jan 2027): the person sends the code to us. Tied to the browser that asked (`browserHash`), verified by the Fonnte webhook, used once. */
export const waLoginChallenges = pgTable('wa_login_challenges', {
  id: uuid('id').primaryKey().defaultRandom(), portal: text('portal').notNull(), whatsappNumber: text('whatsapp_number').notNull(), codeHash: text('code_hash').notNull(), browserHash: text('browser_hash').notNull(), ipHash: text('ip_hash').notNull(),
  signup: jsonb('signup'), issue: text('issue'), rejectedCount: integer('rejected_count').notNull().default(0),
  issuedAt: time('issued_at').notNull().defaultNow(), expiresAt: time('expires_at').notNull(), openedAt: time('opened_at'), verifiedAt: time('verified_at'), consumedAt: time('consumed_at'),
}, (t) => [uniqueIndex('wa_login_code_unique').on(t.codeHash), index('wa_login_issued_index').on(t.issuedAt), index('wa_login_ip_issued_index').on(t.ipHash, t.issuedAt), check('wa_login_portal_valid', sql`${t.portal} in ('app', 'merchant')`), check('wa_login_issue_valid', sql`${t.issue} is null or ${t.issue} in ('OTHER_NUMBER', 'TEXT_CHANGED')`), check('wa_login_rejected_bounds', sql`${t.rejectedCount} between 0 and 5`)]);
export const stepUpChallenges = pgTable('step_up_challenges', {
  id: uuid('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id), sessionId: uuid('session_id').notNull().references(() => sessions.id), deviceId: uuid('device_id').notNull().references(() => devices.id),
  whatsappNumber: text('whatsapp_number').notNull(), codeHash: text('code_hash').notNull(), attempts: integer('attempts').notNull().default(0), maxAttempts: integer('max_attempts').notNull().default(5), deliveryStatus: text('delivery_status').notNull().default('PENDING'),
  issuedAt: time('issued_at').notNull().defaultNow(), expiresAt: time('expires_at').notNull(), consumedAt: time('consumed_at'),
}, t => [index('step_up_account_issued_index').on(t.userId, t.issuedAt), index('step_up_phone_issued_index').on(t.whatsappNumber, t.issuedAt), check('step_up_attempt_bounds', sql`${t.attempts} >= 0 and ${t.attempts} <= ${t.maxAttempts} and ${t.maxAttempts} = 5`)]);
// Login Google (M15): one active Google identity per account, linked from Profil after WhatsApp OTP + self step-up. Phone stays the primary identity — this is an alternate sign-in path only.
export const accountGoogleIdentities = pgTable('account_google_identities', {
  id: uuid('id').primaryKey().defaultRandom(), userId: uuid('user_id').notNull().references(() => users.id), googleSub: text('google_sub').notNull(), email: text('email').notNull(),
  linkedAt: time('linked_at').notNull().defaultNow(), revokedAt: time('revoked_at'),
}, t => [uniqueIndex('account_google_user_active_unique').on(t.userId).where(sql`${t.revokedAt} is null`), uniqueIndex('account_google_sub_active_unique').on(t.googleSub).where(sql`${t.revokedAt} is null`)]);
export const aiActionRequests = pgTable('ai_action_requests', {
  id: uuid('id').primaryKey().defaultRandom(), actorType: text('actor_type').notNull().default('HUMAN'), requesterId: uuid('requester_id').notNull().references(() => users.id), requesterSessionId: uuid('requester_session_id').notNull().references(() => sessions.id), requesterVersion: uuid('requester_version').notNull(), actionKey: text('action_key').notNull(), targetType: text('target_type').notNull(), targetId: uuid('target_id').notNull(), command: jsonb('command').notNull(), targetSnapshot: jsonb('target_snapshot').notNull(), evidenceId: uuid('evidence_id').notNull(), policyVersion: text('policy_version').notNull(), status: text('status').notNull().default('PENDING_APPROVAL'), expiresAt: time('expires_at').notNull(), createdAt: time('created_at').notNull().defaultNow(), executedAt: time('executed_at'),
});
export const aiActionApprovals = pgTable('ai_action_approvals', {
  id: uuid('id').primaryKey().defaultRandom(), requestId: uuid('request_id').notNull().references(() => aiActionRequests.id), approverId: uuid('approver_id').notNull().references(() => users.id), decision: text('decision').notNull(), reason: text('reason').notNull(), evidenceRefs: jsonb('evidence_refs').notNull(), createdAt: time('created_at').notNull().defaultNow(),
}, t => [uniqueIndex('rbac_approval_once').on(t.requestId)]);
export const rbacIdempotency = pgTable('rbac_idempotency', {
  id: uuid('id').primaryKey().defaultRandom(), actorId: uuid('actor_id').notNull().references(() => users.id), path: text('path').notNull(), key: text('key').notNull(), fingerprint: text('fingerprint').notNull(), requestId: uuid('request_id').notNull().references(() => aiActionRequests.id), result: jsonb('result'), createdAt: time('created_at').notNull().defaultNow(),
}, t => [uniqueIndex('rbac_idempotency_actor_path_key').on(t.actorId, t.path, t.key)]);
export const auditLogs = pgTable('audit_logs', { id: uuid('id').primaryKey().defaultRandom(), actorType: text('actor_type').notNull(), actorId: uuid('actor_id'), source: text('source').notNull(), action: text('action').notNull(), entityType: text('entity_type').notNull(), entityId: uuid('entity_id'), beforeData: jsonb('before_data'), afterData: jsonb('after_data'), metadata: jsonb('metadata').notNull().default({}), correlationId: text('correlation_id').notNull(), occurredAt: time('occurred_at').notNull().defaultNow() }, (t) => [index('audit_occurred_index').on(t.occurredAt, t.id), index('audit_action_occurred_index').on(t.action, t.occurredAt), index('audit_entity_occurred_index').on(t.entityType, t.occurredAt), index('audit_actor_occurred_index').on(t.actorId, t.occurredAt)]);

// ---- AI agent registry (AI_AGENTS.md §4.1, §4.2) -----------------------------------------------
// Canonical, immutable registry of Hermes core agents. Seed-only (scripts/seed.ts): the registry is
// the source of truth for agent identity, scope, tool set, and risk policy. It is NOT a user-created
// table — rows are inserted idempotently by ensureAiAgentDefaults() and never mutated at runtime.
export const aiAgents = pgTable('ai_agents', {
  id: uuid('id').primaryKey().defaultRandom(),
  agentKey: text('agent_key').notNull().unique(),
  displayName: text('display_name').notNull(),
  version: text('version').notNull(),
  policyVersion: text('policy_version').notNull(),
  allowedTools: jsonb('allowed_tools').notNull(),
  allowedRoles: jsonb('allowed_roles').notNull(),
  scope: text('scope').notNull(),
  riskPolicy: text('risk_policy').notNull(),
  timeoutMs: integer('timeout_ms').notNull().default(10000),
  maxRetries: integer('max_retries').notNull().default(2),
  owner: text('owner').notNull(),
  status: text('status').notNull().default('ACTIVE'),
  deprecatedAt: time('deprecated_at'),
  deprecatedReason: text('deprecated_reason'),
  replacedBy: text('replaced_by'),
  ...timestamps(),
}, (t) => [check('ai_agents_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE', 'DEPRECATED')`)]);

/** AI action governance queue (AGENTS.md §7.4-§7.5, Owner decision 12 Okt 2026): every AI tool call is checked
 * against the calling agent's `allowedTools` (ai_agents, above) before anything else, and any tool classified as
 * high-impact (AI_TOOLS_REQUIRING_APPROVAL in ai/governance.ts) is recorded here as PENDING instead of executing —
 * a human must Approve/Reject before a caller may proceed. Separate from ai_action_requests (that one is the
 * pre-existing HUMAN dual-control table for Owner/permission changes — a different flow with a different actor
 * model, not reused here to avoid conflating the two). No tool any agent is allowed today needs this path (every
 * current tool is already within AGENTS.md §7.3's pre-approved list) — this exists so the gate is ready before
 * any agent is ever given a genuinely restricted tool, per Owner decision. */
export const aiActionProposals = pgTable('ai_action_proposals', {
  id: uuid('id').primaryKey().defaultRandom(),
  agentKey: text('agent_key').notNull(),
  toolKey: text('tool_key').notNull(),
  targetType: text('target_type').notNull(),
  targetId: uuid('target_id'),
  proposedAction: text('proposed_action').notNull(),
  dataChange: jsonb('data_change').notNull(),
  impact: text('impact').notNull(),
  evidence: text('evidence').notNull(),
  status: text('status').notNull().default('PENDING'),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: time('decided_at'),
  decisionNote: text('decision_note'),
  correlationId: text('correlation_id').notNull(),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  index('ai_action_proposals_status_index').on(t.status, t.createdAt),
  check('ai_action_proposals_status_valid', sql`${t.status} in ('PENDING', 'APPROVED', 'REJECTED')`),
]);

// ---- Module M1: areas, files, drivers and onboarding (DATABASE.md §6, §9, §14.4) ----------------

export const areas = pgTable('areas', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  parentAreaId: uuid('parent_area_id'),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [check('areas_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`)]);

export const fileAssets = pgTable('file_assets', {
  id: uuid('id').primaryKey().defaultRandom(),
  storageProvider: text('storage_provider').notNull().default('LOCAL'),
  bucket: text('bucket').notNull().default('local'),
  objectKey: text('object_key').notNull().unique(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  checksum: text('checksum').notNull(),
  visibility: text('visibility').notNull().default('PRIVATE'),
  ownerType: text('owner_type').notNull(),
  ownerId: uuid('owner_id'),
  uploadedBy: uuid('uploaded_by').references(() => users.id),
  createdAt: time('created_at').notNull().defaultNow(),
  deletedAt: time('deleted_at'),
}, (t) => [index('file_assets_owner_index').on(t.ownerType, t.ownerId), index('file_assets_checksum_index').on(t.checksum), check('file_assets_visibility_valid', sql`${t.visibility} in ('PRIVATE', 'PUBLIC')`)]);

export const idempotencyRecords = pgTable('idempotency_records', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorKey: text('actor_key').notNull(),
  path: text('path').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  fingerprint: text('fingerprint').notNull(),
  status: text('status').notNull().default('IN_PROGRESS'),
  responseStatus: integer('response_status'),
  response: jsonb('response'),
  createdAt: time('created_at').notNull().defaultNow(),
  completedAt: time('completed_at'),
}, (t) => [uniqueIndex('idempotency_actor_path_key').on(t.actorKey, t.path, t.idempotencyKey), check('idempotency_status_valid', sql`${t.status} in ('IN_PROGRESS', 'COMPLETED')`)]);

export const drivers = pgTable('drivers', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id).unique(),
  driverCode: text('driver_code').notNull().unique(),
  // Nama panggilan on the live map, e.g. "Misbach" (Owner, 6 Okt 2026). Unique, case-insensitive.
  username: text('username'),
  areaId: uuid('area_id').notNull().references(() => areas.id),
  status: text('status').notNull().default('ACTIVE'),
  verificationStatus: text('verification_status').notNull().default('VERIFIED'),
  bidStatus: text('bid_status').notNull().default('OFF_BID'),
  currentOperationalState: text('current_operational_state'),
  currentActiveOrderCount: integer('current_active_order_count').notNull().default(0),
  /** When the driver last became STAY (waiting for work). Oldest first is the FIFO queue admins see. Null unless STAY. */
  staySince: time('stay_since'),
  /** Offers declined or ignored in a row on `offerMissDate`; at 2 the driver goes to the end of the STAY queue and this returns to 0. */
  offerMissCount: integer('offer_miss_count').notNull().default(0),
  offerMissDate: text('offer_miss_date'),
  /** Gacor badge (Owner, 13 Nov 2026): set when an admin adds the driver to the Gacor list, null for regular drivers. Gacor drivers get dispatch offers first. */
  gacorSince: time('gacor_since'),
  /** An admin ignored the Gacor recommendation for this driver; it is not suggested again for 30 days. */
  gacorDismissedAt: time('gacor_dismissed_at'),
  /** { average (smoothed), count (ratings that count), raw_average, is_new (fewer than 30 finished orders) } recomputed by modules/ratings/quality.ts. */
  ratingSummary: jsonb('rating_summary'),
  /** Quality score 0-100 (rating 50, punctuality and completion 30, complaints and declined offers 20); null for a driver in Training. */
  qualityScore: numeric('quality_score', { precision: 5, scale: 1 }),
  qualityUpdatedAt: time('quality_updated_at'),
  balanceAmount: integer('balance_amount').notNull().default(0),
  lastOnlineAt: time('last_online_at'),
  /** The driver's app reported the phone's GPS off while ON BID (Cak Ed, 22 Des 2026): no new orders until a position arrives again. Null while it is on. */
  gpsOffAt: time('gps_off_at'),
  nik: text('nik'),
  email: text('email'),
  gender: text('gender'),
  birthDate: text('birth_date'),
  education: text('education'),
  addressText: text('address_text'),
  regionName: text('region_name'),
  /** BPJSTK paid through the daily deduction (iuran harian). Mutually exclusive with `bpjstkMonthlyStart`. */
  bpjstkActive: boolean('bpjstk_active').notNull().default(false),
  /** Cak Ed, 23 Nov 2026: BPJSTK paid once a month instead. YYYY-MM-DD of the first payment; the saldo is charged on that day of every month (clamped to the month's last day). */
  bpjstkMonthlyStart: text('bpjstk_monthly_start'),
  /** Privilege switches (Cak Ed, 22 Nov 2026, poin 15): free of iuran operasional, and free of every denda (target and bolos). BPJSTK still applies. */
  duesExempt: boolean('dues_exempt').notNull().default(false),
  penaltyExempt: boolean('penalty_exempt').notNull().default(false),
  /** Akun Uji Coba (Cak Ed, 30 Nov 2026): Owner, Admin OPS or HRD test orders away from the field, so Validasi Region is skipped. */
  regionCheckExempt: boolean('region_check_exempt').notNull().default(false),
  bankName: text('bank_name'),
  bankAccountNumber: text('bank_account_number'),
  /** Owner, 21 Okt 2026 (poin 23): only drivers an Admin designated may collect outlet data; `collectorFeeAmount` is the Rp per approved outlet. */
  dataCollector: boolean('data_collector').notNull().default(false),
  collectorFeeAmount: integer('collector_fee_amount').notNull().default(0),
  joinedAt: time('joined_at').notNull().defaultNow(),
  ...timestamps(),
}, (t) => [
  index('drivers_area_state_index').on(t.areaId, t.currentOperationalState, t.verificationStatus),
  uniqueIndex('drivers_nik_active_unique').on(t.nik).where(sql`${t.deletedAt} is null and ${t.nik} is not null`),
  index('drivers_driver_code_trgm_index').using('gin', t.driverCode.op('gin_trgm_ops')),
  check('drivers_status_valid', sql`${t.status} in ('ACTIVE', 'TRAINING', 'INACTIVE', 'SUSPENDED', 'BLACKLISTED')`),
  check('drivers_verification_valid', sql`${t.verificationStatus} in ('PENDING', 'VERIFIED', 'REJECTED')`),
  check('drivers_bid_valid', sql`${t.bidStatus} in ('OFF_BID', 'ON_BID', 'BREAK')`),
  check('drivers_state_valid', sql`${t.currentOperationalState} is null or ${t.currentOperationalState} in ('STAY', 'ON_PROGRESS', 'BREAK')`),
]);

export const driverVehicles = pgTable('driver_vehicles', {
  id: uuid('id').primaryKey().defaultRandom(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  brandModel: text('brand_model').notNull(),
  plateNumber: text('plate_number').notNull(),
  manufactureYear: integer('manufacture_year'),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [index('driver_vehicles_driver_index').on(t.driverId)]);

export const driverDocuments = pgTable('driver_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  docType: text('doc_type').notNull(),
  fileAssetId: uuid('file_asset_id').notNull().references(() => fileAssets.id),
  expiresOn: text('expires_on'),
  verificationStatus: text('verification_status').notNull().default('VERIFIED'),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  index('driver_documents_driver_index').on(t.driverId),
  check('driver_documents_type_valid', sql`${t.docType} in ('KTP', 'SIM', 'STNK', 'VEHICLE_PHOTO', 'SELFIE')`),
]);

export const driverApplications = pgTable('driver_applications', {
  id: uuid('id').primaryKey().defaultRandom(),
  status: text('status').notNull().default('PENDING'),
  whatsappNumber: text('whatsapp_number').notNull(),
  fullName: text('full_name').notNull(),
  email: text('email'),
  nik: text('nik').notNull(),
  gender: text('gender').notNull(),
  birthDate: text('birth_date').notNull(),
  education: text('education'),
  addressText: text('address_text').notNull(),
  regionName: text('region_name').notNull(),
  vehicleBrandModel: text('vehicle_brand_model').notNull(),
  plateNumber: text('plate_number').notNull(),
  vehicleYear: integer('vehicle_year'),
  simExpiresOn: text('sim_expires_on').notNull(),
  stnkExpiresOn: text('stnk_expires_on').notNull(),
  bankName: text('bank_name'),
  bankAccountNumber: text('bank_account_number'),
  platformExperience: text('platform_experience'),
  platformName: text('platform_name'),
  /** Area code of the landing link the applicant came from (/gabung/<jenis>/<KODE>), kept as source info for the reviewing Admin. */
  registrationAreaCode: text('registration_area_code'),
  selfieAssetId: uuid('selfie_asset_id').notNull().references(() => fileAssets.id),
  simAssetId: uuid('sim_asset_id').notNull().references(() => fileAssets.id),
  stnkAssetId: uuid('stnk_asset_id').notNull().references(() => fileAssets.id),
  vehiclePhotoAssetId: uuid('vehicle_photo_asset_id').notNull().references(() => fileAssets.id),
  ktpAssetId: uuid('ktp_asset_id').references(() => fileAssets.id),
  /** Set explicitly at submission (never relying on the default) once the applicant has checked the consent box. */
  consentAcceptedAt: time('consent_accepted_at').notNull().defaultNow(),
  submittedAt: time('submitted_at').notNull().defaultNow(),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: time('reviewed_at'),
  reviewNote: text('review_note'),
  driverId: uuid('driver_id').references(() => drivers.id),
  /** Interview invitation sent by Ops (status INTERVIEW). */
  interviewAt: time('interview_at'),
  interviewLocation: text('interview_location'),
  interviewInvitedAt: time('interview_invited_at'),
  /** Personal confirmation link for the applicant (random, 43 chars); the applicant answers Hadir / Tidak Bisa / Minta Jadwal Lain without calling HRD. */
  interviewToken: text('interview_token'),
  interviewResponse: text('interview_response'),
  interviewResponseNote: text('interview_response_note'),
  interviewRespondedAt: time('interview_responded_at'),
  interviewReminderSentAt: time('interview_reminder_sent_at'),
  /** What really happened on interview day, marked by HRD / Ops. */
  interviewAttendance: text('interview_attendance'),
  interviewAttendanceMarkedAt: time('interview_attendance_marked_at'),
  interviewAttendanceMarkedBy: uuid('interview_attendance_marked_by').references(() => users.id),
}, (t) => [
  uniqueIndex('driver_applications_interview_token').on(t.interviewToken).where(sql`${t.interviewToken} is not null`),
  check('driver_applications_interview_response_valid', sql`${t.interviewResponse} is null or ${t.interviewResponse} in ('ATTENDING', 'DECLINED', 'RESCHEDULE')`),
  check('driver_applications_interview_attendance_valid', sql`${t.interviewAttendance} is null or ${t.interviewAttendance} in ('ARRIVED', 'NO_SHOW')`),
  index('driver_applications_status_index').on(t.status, t.submittedAt),
  uniqueIndex('driver_applications_pending_phone').on(t.whatsappNumber).where(sql`${t.status} in ('PENDING', 'INTERVIEW')`),
  uniqueIndex('driver_applications_pending_nik').on(t.nik).where(sql`${t.status} in ('PENDING', 'INTERVIEW')`),
  check('driver_applications_status_valid', sql`${t.status} in ('PENDING', 'INTERVIEW', 'APPROVED', 'REJECTED')`),
]);

// ---- Module M2: driver status, attendance and geofence (DATABASE.md §9.3, §6.4) ----------------

/** Latest known position of a driver who is ON BID or on BREAK. One row per driver, overwritten on every report and deleted at OFF BID: no location history is kept. */
/** One row per driver an order was offered to. At most one PENDING offer per order and per driver. */
export const orderOffers = pgTable('order_offers', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  status: text('status').notNull().default('PENDING'),
  offeredAt: time('offered_at').notNull().defaultNow(),
  expiresAt: time('expires_at').notNull(),
  respondedAt: time('responded_at'),
  /** Which round of the dispatch order this offer came from: GACOR first, then the STAY queue, then drivers rated 4.5 or more. */
  tier: text('tier').notNull().default('STAY'),
}, (t) => [
  uniqueIndex('order_offers_one_pending_per_order').on(t.orderId).where(sql`${t.status} = 'PENDING'`),
  uniqueIndex('order_offers_one_pending_per_driver').on(t.driverId).where(sql`${t.status} = 'PENDING'`),
  index('order_offers_order_index').on(t.orderId, t.offeredAt),
  check('order_offers_status_valid', sql`${t.status} in ('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED')`),
  check('order_offers_tier_valid', sql`${t.tier} in ('GACOR', 'STAY', 'RATING', 'REQUEST')`),
]);

export const driverLocations = pgTable('driver_locations', {
  driverId: uuid('driver_id').primaryKey().references(() => drivers.id),
  latitude: numeric('latitude', { precision: 9, scale: 6 }).notNull(),
  longitude: numeric('longitude', { precision: 9, scale: 6 }).notNull(),
  accuracyM: integer('accuracy_m'),
  recordedAt: time('recorded_at').notNull().defaultNow(),
}, (t) => [check('driver_locations_range_valid', sql`${t.latitude} between -90 and 90 and ${t.longitude} between -180 and 180`)]);

export const driverStatusEvents = pgTable('driver_status_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  fromState: text('from_state').notNull(),
  toState: text('to_state').notNull(),
  reason: text('reason'),
  source: text('source').notNull(),
  actorId: uuid('actor_id').references(() => users.id),
  occurredAt: time('occurred_at').notNull().defaultNow(),
}, (t) => [
  index('driver_status_events_driver_index').on(t.driverId, t.occurredAt),
  check('driver_status_events_source_valid', sql`${t.source} in ('DRIVER', 'ADMIN', 'SYSTEM')`),
]);

/** Owner/admin broadcast to every driver (replaces the old "setoran/aksi cepat" strip on Beranda). One message,
 * shown to all drivers; each driver's own read state is tracked separately in driverAnnouncementReads. */
export const driverAnnouncements = pgTable('driver_announcements', {
  id: uuid('id').primaryKey().defaultRandom(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  /** Optional picture shown with the message; owner type ANNOUNCEMENT in file_assets, readable by every driver and by notification managers. */
  imageAssetId: uuid('image_asset_id').references(() => fileAssets.id),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  ...timestamps(),
}, (t) => [index('driver_announcements_created_index').on(t.createdAt)]);

export const driverAnnouncementReads = pgTable('driver_announcement_reads', {
  announcementId: uuid('announcement_id').notNull().references(() => driverAnnouncements.id),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  readAt: time('read_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.announcementId, t.driverId] })]);

export const driverAttendance = pgTable('driver_attendance', {
  id: uuid('id').primaryKey().defaultRandom(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  attendanceType: text('attendance_type').notNull(),
  businessDate: text('business_date').notNull(),
  occurredAt: time('occurred_at').notNull().defaultNow(),
  photoAssetId: uuid('photo_asset_id').references(() => fileAssets.id),
  latitude: numeric('latitude', { precision: 9, scale: 6 }),
  longitude: numeric('longitude', { precision: 9, scale: 6 }),
  accuracyM: integer('accuracy_m'),
  locationNote: text('location_note'),
  geofenceStatus: text('geofence_status').notNull(),
  distanceM: integer('distance_m'),
  dresscodeStatus: text('dresscode_status').notNull().default('UNCHECKED'),
  /** Share of Cak Ed purple in the check-in photo, measured on the driver's device (advisory, see purpleShare in web/ui/files.ts). */
  dresscodePurplePercent: integer('dresscode_purple_percent'),
}, (t) => [
  index('driver_attendance_driver_date_index').on(t.driverId, t.businessDate),
  uniqueIndex('driver_attendance_once_per_type_day').on(t.driverId, t.businessDate, t.attendanceType),
  check('driver_attendance_type_valid', sql`${t.attendanceType} in ('CHECK_IN', 'CHECK_OUT')`),
  check('driver_attendance_geofence_valid', sql`${t.geofenceStatus} in ('INSIDE', 'OUTSIDE', 'UNKNOWN', 'DISABLED')`),
]);

export const geofenceConfigs = pgTable('geofence_configs', {
  id: uuid('id').primaryKey().defaultRandom(),
  areaId: uuid('area_id').notNull().references(() => areas.id),
  name: text('name').notNull(),
  latitude: numeric('latitude', { precision: 9, scale: 6 }).notNull(),
  longitude: numeric('longitude', { precision: 9, scale: 6 }).notNull(),
  radiusM: integer('radius_m').notNull(),
  enforced: boolean('enforced').notNull().default(false),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [
  uniqueIndex('geofence_active_area_unique').on(t.areaId).where(sql`${t.status} = 'ACTIVE' and ${t.deletedAt} is null`),
  check('geofence_radius_valid', sql`${t.radiusM} between 50 and 100000`),
  check('geofence_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
]);

// ---- Module M3: service, tariff and rule master data (DATABASE.md §6.3, §6.4, §11) ----------------

export const serviceTypes = pgTable('service_types', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description'),
  serviceFamily: text('service_family').notNull(),
  fareRatio: numeric('fare_ratio', { precision: 6, scale: 3 }).notNull().default('1'),
  minimumFare: integer('minimum_fare').notNull().default(0),
  sameDirectionSurcharge: integer('same_direction_surcharge').notNull().default(0),
  status: text('status').notNull().default('ACTIVE'),
  sortOrder: integer('sort_order').notNull().default(0),
  ...timestamps(),
}, (t) => [
  check('service_types_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('service_types_pricing_valid', sql`${t.fareRatio} > 0 and ${t.minimumFare} >= 0 and ${t.sameDirectionSurcharge} >= 0`),
]);

export const setupCharges = pgTable('setup_charges', {
  id: uuid('id').primaryKey().defaultRandom(),
  areaId: uuid('area_id').notNull().references(() => areas.id),
  regionName: text('region_name').notNull(),
  regionKey: text('region_key').notNull(),
  tariffType: text('tariff_type').notNull(),
  amount: integer('amount').notNull(),
  effectiveStart: time('effective_start').notNull().defaultNow(),
  effectiveEnd: time('effective_end'),
  status: text('status').notNull().default('ACTIVE'),
  createdBy: uuid('created_by').references(() => users.id),
  ...timestamps(),
}, (t) => [
  uniqueIndex('setup_charges_active_unique').on(t.areaId, t.regionKey, t.tariffType).where(sql`${t.status} = 'ACTIVE' and ${t.deletedAt} is null`),
  index('setup_charges_lookup_index').on(t.areaId, t.status, t.regionKey),
  index('setup_charges_region_name_trgm_index').using('gin', t.regionName.op('gin_trgm_ops')),
  check('setup_charges_type_valid', sql`${t.tariffType} in ('LAMKOT', 'NO_LAMKOT')`),
  check('setup_charges_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('setup_charges_amount_valid', sql`${t.amount} > 0`),
]);

export const additionalCharges = pgTable('additional_charges', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  calculation: text('calculation').notNull(),
  ratioPercent: numeric('ratio_percent', { precision: 5, scale: 2 }),
  minimumAmount: integer('minimum_amount').notNull().default(0),
  fixedAmount: integer('fixed_amount'),
  thresholdAmount: integer('threshold_amount'),
  /** WAITING only: minutes of waiting that are free before each fixed block is charged (Owner, 4 Okt 2026). */
  thresholdMinutes: integer('threshold_minutes'),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [
  check('additional_charges_code_valid', sql`${t.code} in ('ORDER', 'EXTRA_STOP', 'WAITING', 'NIGHT', 'RAIN', 'OUT_OF_OPERATION', 'ROUND_TRIP', 'PARKING', 'SPECIAL_FEE', 'CASH_ADMIN')`),
  check('additional_charges_calculation_valid', sql`${t.calculation} in ('RATIO', 'FIXED')`),
  check('additional_charges_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('additional_charges_amounts_valid', sql`${t.minimumAmount} >= 0 and (${t.ratioPercent} is null or ${t.ratioPercent} between 0 and 100)`),
]);

/** Which units (Pcs/Porsi/Box/...) the driver order form offers for a given service family. Owner-managed master data. */
export const serviceUnits = pgTable('service_units', {
  id: uuid('id').primaryKey().defaultRandom(),
  serviceFamily: text('service_family').notNull(),
  name: text('name').notNull(),
  nameNormalized: text('name_normalized').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [
  uniqueIndex('service_units_family_name_unique').on(t.serviceFamily, t.nameNormalized).where(sql`${t.deletedAt} is null`),
  check('service_units_family_valid', sql`${t.serviceFamily} in ('FOOD', 'SHOP', 'DELIVERY', 'BIKE', 'CAR', 'HEWAN', 'RANDOM_SARAN', 'RANDOM_LARANG')`),
  check('service_units_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
]);

/**
 * Extra charge based on how many items are in one order (`order_count`), per service (not per family — Food and
 * Shop can have different tiers). Ratio applies to the delivery fee rounded UP to the nearest Rp1,000.
 */
export const serviceQuantityTiers = pgTable('service_quantity_tiers', {
  id: uuid('id').primaryKey().defaultRandom(),
  serviceCode: text('service_code').notNull().references(() => serviceTypes.code),
  minQty: integer('min_qty').notNull(),
  maxQty: integer('max_qty'),
  // Satuan this tier belongs to (Owner, 6 Okt 2026). Empty means every satuan of the service.
  unit: text('unit'),
  ratioPercent: numeric('ratio_percent', { precision: 5, scale: 2 }).notNull().default('0'),
  // ORDER = rasio dari ongkir berdasar jumlah order (satuan). ITEM = Rp per item mulai item ke-`min_qty` (jumlah jenis produk, Owner 21 Okt 2026).
  kind: text('kind').notNull().default('ORDER'),
  amountPerItem: integer('amount_per_item').notNull().default(0),
  sortOrder: integer('sort_order').notNull().default(0),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [
  index('service_quantity_tiers_service_index').on(t.serviceCode, t.status),
  check('service_quantity_tiers_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('service_quantity_tiers_range_valid', sql`${t.minQty} >= 0 and (${t.maxQty} is null or ${t.maxQty} >= ${t.minQty})`),
  check('service_quantity_tiers_kind_valid', sql`${t.kind} in ('ORDER', 'ITEM') and ${t.amountPerItem} >= 0`),
  check('service_quantity_tiers_ratio_valid', sql`${t.ratioPercent} >= 0 and ${t.ratioPercent} <= 1000`),
]);

/** Ed Send item validation tiers (Owner decision, 28 Sep 2026): a DIMENSION tier is matched against volumetric kg
 * (L x W x H / 6000), a WEIGHT tier against real kg. A tier covers [min_value, max_value); the very top tier also
 * accepts its own max_value, and anything above the highest max_value is refused by the order form.
 * A SIDE tier (Owner, 23 Nov 2026) is matched against the longest side in cm and only applies once a side reaches
 * 150 cm; it then replaces the DIMENSION and WEIGHT charge. */
export const itemSizeTiers = pgTable('item_size_tiers', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  minValue: numeric('min_value', { precision: 8, scale: 2 }).notNull(),
  maxValue: numeric('max_value', { precision: 8, scale: 2 }).notNull(),
  amount: integer('amount').notNull(),
  /** Percent of the ongkir; the tier charges the larger of `amount` and this share (rounded up to Rp1.000). 0 = fixed amount only (Cak Ed, 1 Des 2026). */
  ratioPercent: numeric('ratio_percent', { precision: 5, scale: 2 }).notNull().default('0'),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [
  index('item_size_tiers_kind_index').on(t.kind, t.status),
  check('item_size_tiers_kind_valid', sql`${t.kind} in ('DIMENSION', 'WEIGHT', 'SIDE')`),
  check('item_size_tiers_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('item_size_tiers_ratio_valid', sql`${t.ratioPercent} between 0 and 100`),
  check('item_size_tiers_range_valid', sql`${t.minValue} >= 0 and ${t.maxValue} > ${t.minValue} and ${t.amount} >= 0`),
]);

export const commissionRules = pgTable('commission_rules', {
  id: uuid('id').primaryKey().defaultRandom(),
  serviceTypeId: uuid('service_type_id').notNull().references(() => serviceTypes.id),
  percent: numeric('percent', { precision: 5, scale: 2 }).notNull(),
  effectiveStart: time('effective_start').notNull().defaultNow(),
  effectiveEnd: time('effective_end'),
  status: text('status').notNull().default('ACTIVE'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('commission_rules_active_unique').on(t.serviceTypeId).where(sql`${t.status} = 'ACTIVE'`),
  check('commission_rules_percent_valid', sql`${t.percent} between 0 and 100`),
  check('commission_rules_status_valid', sql`${t.status} in ('ACTIVE', 'SUPERSEDED')`),
]);

/** Flat admin fee Cak Ed keeps from every completed Marketplace transaction, deducted from the Merchant's own
 * take (never added to what the Customer pays — orders.total_amount is untouched). Owner-only, versioned exactly
 * like commissionRules above so changing the rate never rewrites what past orders already recorded. */
export const merchantFeeRules = pgTable('merchant_fee_rules', {
  id: uuid('id').primaryKey().defaultRandom(),
  amount: integer('amount').notNull(),
  effectiveStart: time('effective_start').notNull().defaultNow(),
  effectiveEnd: time('effective_end'),
  status: text('status').notNull().default('ACTIVE'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('merchant_fee_rules_active_unique').on(t.status).where(sql`${t.status} = 'ACTIVE'`),
  check('merchant_fee_rules_amount_valid', sql`${t.amount} >= 0`),
  check('merchant_fee_rules_status_valid', sql`${t.status} in ('ACTIVE', 'SUPERSEDED')`),
]);

export const operatingHours = pgTable('operating_hours', {
  id: uuid('id').primaryKey().defaultRandom(),
  areaId: uuid('area_id').notNull().references(() => areas.id).unique(),
  opensAt: text('opens_at').notNull().default('07:00'),
  closesAt: text('closes_at').notNull().default('22:00'),
  nightStartsAt: text('night_starts_at').notNull().default('18:00'),
  nightEndsAt: text('night_ends_at').notNull().default('22:00'),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: time('updated_at').notNull().defaultNow(),
}, (t) => [check('operating_hours_format_valid', sql`${t.opensAt} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.closesAt} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.nightStartsAt} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.nightEndsAt} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`)]);

// ---- Module M4: orders, lifecycle, invoices (DATABASE.md §10-12) -------------------------------

export const ORDER_STATUSES = ['WAITING_ADMIN', 'WAITING_DRIVER', 'ACCEPTED', 'ASSIGNED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED', 'CANCELLED', 'FAILED'] as const;
const statusList = sql.raw(ORDER_STATUSES.map((status) => "'" + status + "'").join(', '));

export const cancelReasons = pgTable('cancel_reasons', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  label: text('label').notNull(),
  feePercent: integer('fee_percent').notNull().default(0),
  allowedActors: text('allowed_actors').notNull().default('CUSTOMER,DRIVER,ADMIN'),
  status: text('status').notNull().default('ACTIVE'),
  sortOrder: integer('sort_order').notNull().default(0),
}, (t) => [check('cancel_reasons_fee_valid', sql`${t.feePercent} between 0 and 100`)]);

export const orders = pgTable('orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderCode: text('order_code').notNull().unique(),
  serviceTypeId: uuid('service_type_id').notNull().references(() => serviceTypes.id),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  areaId: uuid('area_id').notNull().references(() => areas.id),
  source: text('source').notNull(),
  status: text('status').notNull(),
  stateVersion: integer('state_version').notNull().default(1),
  /** Tarik/Setor Tunai only (shared/cash-service.ts CashDetail): the money that passes through, never part of the totals. */
  cashDetail: jsonb('cash_detail'),
  paymentMethod: text('payment_method').notNull(),
  paymentStatus: text('payment_status').notNull().default('PENDING'),
  assignedDriverId: uuid('assigned_driver_id').references(() => drivers.id),
  /** Set only for Marketplace orders (source CUSTOMER_PORTAL via a merchant branch) — pickupSnapshot already carries
   * a copy for display, but this real FK is what lets a Merchant list their own incoming orders (AC-MER-005). */
  merchantBranchId: uuid('merchant_branch_id').references(() => merchantBranches.id),
  /** The Merchant's own prep state (Baru/Diproses/Siap Diambil) — separate from and never gating the main order
   * lifecycle `status` above, which Admin/Driver own. Null for non-Marketplace orders. */
  merchantPrepStatus: text('merchant_prep_status'),
  /** Keranjang multi toko (Cak Ed, 7 Des 2026): one checkout of several stores makes one order per store, tied by this id; seq 0 is the main
   * order (ongkir utama, offered to drivers), the others are Tambah Tempat orders that go to the same driver. Null for every other order. */
  checkoutGroupId: uuid('checkout_group_id'),
  checkoutSeq: integer('checkout_seq'),
  /** Snapshot of merchantFeeRules at order creation (Owner decision, 27 Sep 2026) — an internal ledger amount kept
   * from the Merchant's own take, never added to totalAmount (the Customer's bill never changes). Null for
   * non-Marketplace orders. Report-only for now (AC-MER-007): no payout/settlement engine reads this yet. */
  merchantFeeAmount: integer('merchant_fee_amount'),
  partiesSnapshot: jsonb('parties_snapshot').$type<OrderPartiesSnapshot>(),
  customerNameSnapshot: text('customer_name_snapshot').notNull(),
  customerWhatsappSnapshot: text('customer_whatsapp_snapshot').notNull(),
  pickupSnapshot: jsonb('pickup_snapshot').notNull(),
  destinationSnapshot: jsonb('destination_snapshot').notNull(),
  itemDescription: text('item_description'),
  notes: text('notes'),
  subtotalAmount: integer('subtotal_amount').notNull().default(0),
  deliveryFeeAmount: integer('delivery_fee_amount').notNull(),
  additionalChargeAmount: integer('additional_charge_amount').notNull().default(0),
  promoDiscountAmount: integer('promo_discount_amount').notNull().default(0),
  rewardDiscountAmount: integer('reward_discount_amount').notNull().default(0),
  totalAmount: integer('total_amount').notNull(),
  currency: text('currency').notNull().default('IDR'),
  commissionPercent: numeric('commission_percent', { precision: 5, scale: 2 }).notNull(),
  commissionAmount: integer('commission_amount').notNull(),
  /** Boncengan (Owner, 21 Okt 2026): a second driver rides along. The ongkir is multiplied, split main/boncengan, and the commission follows each share. */
  boncenganDriverId: uuid('boncengan_driver_id').references(() => drivers.id),
  boncenganMainPercent: integer('boncengan_main_percent'),
  pricingSnapshot: jsonb('pricing_snapshot').notNull(),
  cancellationReasonCode: text('cancellation_reason_code'),
  cancellationNote: text('cancellation_note'),
  cancelledByType: text('cancelled_by_type'),
  cancellationFeeAmount: integer('cancellation_fee_amount').notNull().default(0),
  /** Set when a driver cancels because the shop/outlet was closed (Cak Ed, 8 Nov 2026): the number of places visited, 2-10. Such an order carries an ongkir and counts as the driver's order. */
  closedShopPlaceCount: integer('closed_shop_place_count'),
  completedAt: time('completed_at'),
  /** Set when the 23:59 close finished an order the driver left open; null for orders the driver completed themselves. */
  autoCompletedAt: time('auto_completed_at'),
  cancelledAt: time('cancelled_at'),
  /** Live location the customer shared from the portal page, on request from the driver. Null until they share it. */
  customerSharedLat: numeric('customer_shared_lat', { precision: 9, scale: 6 }),
  customerSharedLng: numeric('customer_shared_lng', { precision: 9, scale: 6 }),
  customerSharedAt: time('customer_shared_at'),
  /** Optional requested pickup time (Ed Car booking, Owner decision 28 Sep 2026): informational only — the order still
   * starts at WAITING_ADMIN and flows through the normal lifecycle, Admin times the driver assignment by hand. */
  scheduledPickupAt: time('scheduled_pickup_at'),
  /** Automatic offer to STAY drivers (Cak Ed, 12 Nov 2026). Null = not dispatched (the switch is off, or a driver-made order);
   * SCHEDULED = waits for its jadwal jemput; SEARCHING = being offered driver by driver; NEEDS_ADMIN = nobody took it, Ops Admin assigns. */
  dispatchState: text('dispatch_state'),
  dispatchStartedAt: time('dispatch_started_at'),
  /** Marketplace: the customer picked this ON BID driver at checkout (Cak Ed, 13 Nov 2026). The driver gets the offer first, even while busy; a decline or no answer moves on to the usual dispatch. */
  requestedDriverId: uuid('requested_driver_id').references(() => drivers.id),
  /** Marketplace: the customer asked for a Laki-Laki (L) or Perempuan (P) driver; offers and Ops Admin only consider drivers of that gender. */
  requestedGender: text('requested_gender'),
  /** Panel Order (Cak Ed, 30 Des 2026): how the admin chose the driver — MANUAL (admin menunjuk) or AUCTION_GACOR
   * (lelang, Gacor dulu). Null for every other entry point, which keeps the global dispatch switch behaviour. */
  assignmentMode: text('assignment_mode'),
  /** Who converted the chat into this order, taken from Admin OPS attendance — never typed by the admin and never
   * shown in the panel. Null when nobody was recorded on duty (the audit log says why). */
  convertedByAdminId: uuid('converted_by_admin_id').references(() => users.id),
  dutyAttendanceId: uuid('duty_attendance_id'),
  ...timestamps(),
}, (t) => [
  index('orders_status_created_index').on(t.status, t.createdAt),
  // Reports/dashboard/daily-close/weekly-settlement/driver-rating all filter 'status = COMPLETED AND completed_at
  // BETWEEN ...' — without this, Postgres can only narrow by status via orders_status_created_index and then scan
  // every COMPLETED row ever (the table's largest and ever-growing subset) to apply the completed_at range
  // (perf audit, 13 Okt 2026).
  index('orders_status_completed_index').on(t.status, t.completedAt),
  index('orders_area_status_created_index').on(t.areaId, t.status, t.createdAt),
  index('orders_driver_status_index').on(t.assignedDriverId, t.status),
  index('orders_customer_created_index').on(t.customerId, t.createdAt),
  index('orders_merchant_branch_index').on(t.merchantBranchId, t.createdAt),
  index('orders_order_code_trgm_index').using('gin', t.orderCode.op('gin_trgm_ops')),
  index('orders_customer_name_trgm_index').using('gin', t.customerNameSnapshot.op('gin_trgm_ops')),
  index('orders_customer_whatsapp_trgm_index').using('gin', t.customerWhatsappSnapshot.op('gin_trgm_ops')),
  index('orders_boncengan_driver_index').on(t.boncenganDriverId).where(sql`${t.boncenganDriverId} is not null`),
  check('orders_boncengan_valid', sql`${t.boncenganDriverId} is null or (${t.boncenganMainPercent} between 1 and 99 and ${t.boncenganDriverId} <> ${t.assignedDriverId})`),
  check('orders_status_valid', sql`${t.status} in (${statusList})`),
  check('orders_requested_gender_valid', sql`${t.requestedGender} is null or ${t.requestedGender} in ('L', 'P')`),
  check('orders_assignment_mode_valid', sql`${t.assignmentMode} is null or ${t.assignmentMode} in ('MANUAL', 'AUCTION_GACOR')`),
  check('orders_merchant_prep_status_valid', sql`${t.merchantPrepStatus} is null or ${t.merchantPrepStatus} in ('NEW', 'PREPARING', 'READY')`),
  check('orders_source_valid', sql`${t.source} in ('CUSTOMER_PORTAL', 'ADMIN_INPUT', 'DRIVER_SELF_INPUT', 'WHATSAPP_DRAFT')`),
  check('orders_payment_method_valid', sql`${t.paymentMethod} in ('CASH_COD', 'BANK_TRANSFER', 'QRIS')`),
  check('orders_payment_status_valid', sql`${t.paymentStatus} in ('PENDING', 'INSTRUCTION_SENT', 'SUBMITTED', 'VERIFIED', 'FAILED', 'REFUNDED')`),
  check('orders_amounts_valid', sql`${t.deliveryFeeAmount} >= 0 and ${t.additionalChargeAmount} >= 0 and ${t.subtotalAmount} >= 0 and ${t.promoDiscountAmount} >= 0 and ${t.rewardDiscountAmount} >= 0 and ${t.totalAmount} >= 0 and ${t.commissionAmount} >= 0 and ${t.cancellationFeeAmount} >= 0`),
  check('orders_total_consistent', sql`${t.totalAmount} = ${t.subtotalAmount} + ${t.deliveryFeeAmount} + ${t.additionalChargeAmount} - ${t.promoDiscountAmount} - ${t.rewardDiscountAmount}`),
]);

export const orderEvents = pgTable('order_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id),
  eventType: text('event_type').notNull(),
  fromStatus: text('from_status'),
  toStatus: text('to_status'),
  actorType: text('actor_type').notNull(),
  actorId: uuid('actor_id'),
  source: text('source').notNull(),
  occurredAt: time('occurred_at').notNull().defaultNow(),
  metadata: jsonb('metadata').notNull().default({}),
}, (t) => [index('order_events_order_time_index').on(t.orderId, t.occurredAt)]);

export const orderAssignments = pgTable('order_assignments', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  mode: text('mode').notNull(),
  status: text('status').notNull().default('ACTIVE'),
  assignedAt: time('assigned_at').notNull().defaultNow(),
  endedAt: time('ended_at'),
}, (t) => [
  uniqueIndex('order_assignments_one_active').on(t.orderId).where(sql`${t.status} = 'ACTIVE'`),
  index('order_assignments_driver_index').on(t.driverId, t.status),
  check('order_assignments_mode_valid', sql`${t.mode} in ('SELF_INPUT', 'DIRECT_ASSIGN', 'OFFER_ACCEPTED')`),
  check('order_assignments_status_valid', sql`${t.status} in ('ACTIVE', 'ENDED')`),
]);

export const driverProgressSnapshots = pgTable('driver_progress_snapshots', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  progressType: text('progress_type').notNull(),
  latitude: numeric('latitude', { precision: 9, scale: 6 }),
  longitude: numeric('longitude', { precision: 9, scale: 6 }),
  accuracyM: integer('accuracy_m'),
  evidenceAssetId: uuid('evidence_asset_id').references(() => fileAssets.id),
  source: text('source').notNull().default('DRIVER'),
  recordedAt: time('recorded_at').notNull().defaultNow(),
}, (t) => [index('driver_progress_order_index').on(t.orderId, t.progressType, t.recordedAt)]);

export const payments = pgTable('payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id).unique(),
  method: text('method').notNull(),
  status: text('status').notNull().default('PENDING'),
  amount: integer('amount').notNull(),
  proofAssetId: uuid('proof_asset_id').references(() => fileAssets.id),
  claimStatus: text('claim_status').notNull().default('NOT_APPLICABLE'),
  claimId: uuid('claim_id'),
  ...timestamps(),
}, (t) => [
  index('payments_status_created_index').on(t.status, t.createdAt),
  check('payments_method_valid', sql`${t.method} in ('CASH_COD', 'BANK_TRANSFER', 'QRIS')`),
  check('payments_status_valid', sql`${t.status} in ('PENDING', 'INSTRUCTION_SENT', 'SUBMITTED', 'VERIFIED', 'FAILED', 'REFUNDED')`),
  check('payments_claim_valid', sql`${t.claimStatus} in ('NOT_APPLICABLE', 'NOT_CLAIMED', 'SUBMITTED', 'PAID_OUT')`),
]);

export const invoices = pgTable('invoices', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id).unique(),
  invoiceNumber: text('invoice_number').notNull().unique(),
  status: text('status').notNull().default('DRAFT'),
  totalAmount: integer('total_amount').notNull(),
  issuedAt: time('issued_at').notNull().defaultNow(),
  finalizedAt: time('finalized_at'),
  ...timestamps(),
}, (t) => [check('invoices_status_valid', sql`${t.status} in ('DRAFT', 'FINAL', 'VOID')`)]);

export const invoiceItems = pgTable('invoice_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id),
  kind: text('kind').notNull(),
  label: text('label').notNull(),
  amount: integer('amount').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
}, (t) => [index('invoice_items_invoice_index').on(t.invoiceId, t.sortOrder), check('invoice_items_kind_valid', sql`${t.kind} in ('DELIVERY_FEE', 'ADDITIONAL_CHARGE', 'DISCOUNT', 'CANCELLATION_FEE', 'PRODUCT')`)]);

export const orderPortalLinks = pgTable('order_portal_links', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id).unique(),
  tokenHash: text('token_hash').notNull().unique(),
  /** The token sealed with the server secret so the same link can be re-sent in the invoice message. Null on links issued before M12. */
  tokenSealed: text('token_sealed'),
  expiresAt: time('expires_at').notNull(),
  revokedAt: time('revoked_at'),
  createdAt: time('created_at').notNull().defaultNow(),
  /** First and latest time the customer opened this invoice link, and how many separate visits (a visit = 10+ minutes since the previous one). Feeds the reward statistics. */
  firstViewedAt: time('first_viewed_at'),
  lastViewedAt: time('last_viewed_at'),
  viewCount: integer('view_count').notNull().default(0),
}, (t) => [index('order_portal_links_expiry_index').on(t.expiresAt)]);

/** In-app chat between the assigned driver and the customer, scoped to one order. Not a general inbox — each order has its own thread. */
export const orderMessages = pgTable('order_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id),
  senderType: text('sender_type').notNull(),
  /** CUSTOMER: driver and customer. MERCHANT: driver and the merchant of a Food/Shop order (Cak Ed, 16 Nov 2026, poin 11). */
  channel: text('channel').notNull().default('CUSTOMER'),
  body: text('body').notNull(),
  readAt: time('read_at'),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  index('order_messages_order_created_index').on(t.orderId, t.createdAt),
  check('order_messages_sender_type_valid', sql`${t.senderType} in ('DRIVER', 'CUSTOMER', 'MERCHANT')`),
  check('order_messages_channel_valid', sql`${t.channel} in ('CUSTOMER', 'MERCHANT')`),
]);

// ---- Module M5: rewards and ratings (DATABASE.md §12.3, §12.4) ----------------------------------

export const rewardRules = pgTable('reward_rules', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  minOrders: integer('min_orders').notNull().default(10),
  windowDays: integer('window_days').notNull().default(90),
  rewardPercent: numeric('reward_percent', { precision: 5, scale: 2 }).notNull().default('10'),
  roundTo: integer('round_to').notNull().default(1000),
  validityDays: integer('validity_days'),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [
  check('reward_rules_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('reward_rules_values_valid', sql`${t.minOrders} >= 1 and ${t.windowDays} >= 1 and ${t.rewardPercent} between 0 and 100 and ${t.roundTo} >= 1`),
]);

export const rewards = pgTable('rewards', {
  id: uuid('id').primaryKey().defaultRandom(),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  ruleId: uuid('rule_id').notNull().references(() => rewardRules.id),
  ruleSnapshot: jsonb('rule_snapshot').notNull(),
  amount: integer('amount').notNull(),
  status: text('status').notNull().default('AVAILABLE'),
  earnedAt: time('earned_at').notNull().defaultNow(),
  expiresAt: time('expires_at'),
  claimedAt: time('claimed_at'),
  sourceOrderId: uuid('source_order_id').references(() => orders.id),
}, (t) => [
  index('rewards_customer_status_index').on(t.customerId, t.status, t.earnedAt),
  uniqueIndex('rewards_one_per_source_order').on(t.sourceOrderId),
  check('rewards_status_valid', sql`${t.status} in ('AVAILABLE', 'CLAIMED', 'REDEEMED', 'EXPIRED')`),
  check('rewards_amount_valid', sql`${t.amount} > 0`),
]);

export const rewardRedemptions = pgTable('reward_redemptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  rewardId: uuid('reward_id').notNull().references(() => rewards.id),
  orderId: uuid('order_id').notNull().references(() => orders.id).unique(),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  discountAmount: integer('discount_amount').notNull(),
  status: text('status').notNull().default('APPLIED'),
  createdAt: time('created_at').notNull().defaultNow(),
  voidedAt: time('voided_at'),
}, (t) => [check('reward_redemptions_status_valid', sql`${t.status} in ('APPLIED', 'VOID')`), check('reward_redemptions_amount_valid', sql`${t.discountAmount} > 0`)]);

// ---- Voucher Potongan Ongkir (Cak Ed, 20 Des 2026): batch kode voucher buatan Owner/Finance; yang disimpan pelanggan menjadi baris `rewards` CLAIMED (aturan VOUCHER_ONGKIR) ----
export const voucherBatches = pgTable('voucher_batches', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  /** PERSONAL = one 6-character code per person; PUBLIC = one promo code for many people (quota, once per account). */
  kind: text('kind').notNull(),
  amount: integer('amount').notNull(),
  /** Validity after the customer saves the voucher, and/or a fixed end date; the earlier one wins. */
  validityDays: integer('validity_days'), validUntil: time('valid_until'),
  /** Last moment the code can still be saved (optional). */
  claimUntil: time('claim_until'),
  /** Null = every service; otherwise the service codes (ED_FOOD, ED_SHOP, ED_SEND, ED_BIKE, ED_CAR, ED_RANDOM) the voucher works for. */
  serviceCodes: text('service_codes').array(),
  quota: integer('quota').notNull(),
  publicCode: text('public_code'),
  audience: text('audience').notNull().default('ALL'),
  status: text('status').notNull().default('ACTIVE'),
  totalCapAmount: integer('total_cap_amount').notNull(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  decidedBy: uuid('decided_by').references(() => users.id), decidedAt: time('decided_at'), decisionNote: text('decision_note'),
  createdAt: time('created_at').notNull().defaultNow(), updatedAt: time('updated_at').notNull().defaultNow(),
}, (t) => [
  check('voucher_batches_kind_valid', sql`${t.kind} in ('PERSONAL', 'PUBLIC')`),
  check('voucher_batches_status_valid', sql`${t.status} in ('PENDING_APPROVAL', 'ACTIVE', 'DISABLED', 'REJECTED')`),
  check('voucher_batches_audience_valid', sql`${t.audience} in ('ALL', 'NEW_CUSTOMER')`),
  check('voucher_batches_amount_valid', sql`${t.amount} >= 1000 and ${t.amount} <= 1000000`),
  check('voucher_batches_quota_valid', sql`${t.quota} >= 1 and ${t.quota} <= 5000`),
  check('voucher_batches_validity_valid', sql`(${t.validityDays} is not null and ${t.validityDays} >= 1) or ${t.validUntil} is not null`),
  check('voucher_batches_public_code_valid', sql`(${t.kind} = 'PUBLIC' and ${t.publicCode} is not null) or (${t.kind} = 'PERSONAL' and ${t.publicCode} is null)`),
  uniqueIndex('voucher_batches_public_code_unique').on(sql`upper(${t.publicCode})`).where(sql`${t.publicCode} is not null`),
]);

export const vouchers = pgTable('vouchers', {
  id: uuid('id').primaryKey().defaultRandom(),
  batchId: uuid('batch_id').notNull().references(() => voucherBatches.id),
  /** The 6-character code of a PERSONAL voucher; a PUBLIC batch has one row per customer who saved it, without a code. */
  code: text('code'),
  recipientName: text('recipient_name'), recipientWhatsapp: text('recipient_whatsapp'),
  status: text('status').notNull().default('AVAILABLE'),
  claimedBy: uuid('claimed_by').references(() => customers.id), claimedAt: time('claimed_at'),
  rewardId: uuid('reward_id').references(() => rewards.id),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  check('vouchers_status_valid', sql`${t.status} in ('AVAILABLE', 'CLAIMED', 'DISABLED')`),
  uniqueIndex('vouchers_code_unique').on(t.code).where(sql`${t.code} is not null`),
  index('vouchers_batch_status_index').on(t.batchId, t.status),
  index('vouchers_claimed_by_index').on(t.claimedBy),
]);

// ---- Game Balap Motor (Cak Ed, 30 Nov 2026): a racing game customers play while waiting for a driver --------------------------
export const gamePlayers = pgTable('game_players', {
  customerId: uuid('customer_id').primaryKey().references(() => customers.id),
  starterGranted: boolean('starter_granted').notNull().default(true),
  upgrades: jsonb('upgrades').$type<Record<string, number>>().notNull().default(sql`'{"shield":0,"magnet":0,"gold":0,"slow":0}'::jsonb`),
  skin: text('skin').notNull().default('yellow'),
  ownedSkins: jsonb('owned_skins').$type<string[]>().notNull().default(sql`'["yellow"]'::jsonb`),
  createdAt: time('created_at').notNull().defaultNow(), updatedAt: time('updated_at').notNull().defaultNow(),
});
export const gameRuns = pgTable('game_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  month: text('month').notNull(),
  startedAt: time('started_at').notNull().defaultNow(),
  finishedAt: time('finished_at'),
  status: text('status').notNull().default('STARTED'),
  score: integer('score').notNull().default(0), distance: integer('distance').notNull().default(0), coins: integer('coins').notNull().default(0), level: integer('level').notNull().default(1),
  durationMs: integer('duration_ms'),
  flagged: boolean('flagged').notNull().default(false), flagReason: text('flag_reason'),
  disqualifiedBy: uuid('disqualified_by').references(() => users.id), disqualifiedAt: time('disqualified_at'), disqualifyReason: text('disqualify_reason'),
}, (t) => [
  index('game_runs_month_score_index').on(t.month, t.status, t.score),
  index('game_runs_customer_month_index').on(t.customerId, t.month),
  check('game_runs_status_valid', sql`${t.status} in ('STARTED', 'FINISHED', 'DISQUALIFIED')`),
  check('game_runs_values_valid', sql`${t.score} >= 0 and ${t.distance} >= 0 and ${t.coins} >= 0 and ${t.level} >= 1`),
]);
export const gamePurchases = pgTable('game_purchases', {
  id: uuid('id').primaryKey().defaultRandom(),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  kind: text('kind').notNull(), itemKey: text('item_key').notNull(), level: integer('level'), cost: integer('cost').notNull(),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [index('game_purchases_customer_index').on(t.customerId), check('game_purchases_kind_valid', sql`${t.kind} in ('UPGRADE', 'SKIN')`), check('game_purchases_cost_valid', sql`${t.cost} >= 0`)]);
export const gamePrizes = pgTable('game_prizes', {
  id: uuid('id').primaryKey().defaultRandom(),
  month: text('month').notNull(), rank: integer('rank').notNull(),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  runId: uuid('run_id').references(() => gameRuns.id),
  score: integer('score').notNull(), amount: integer('amount').notNull(),
  rewardId: uuid('reward_id').references(() => rewards.id),
  status: text('status').notNull().default('AWARDED'), cancelReason: text('cancel_reason'),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('game_prizes_month_rank_unique').on(t.month, t.rank), check('game_prizes_status_valid', sql`${t.status} in ('AWARDED', 'CANCELLED')`), check('game_prizes_rank_valid', sql`${t.rank} between 1 and 3`)]);

export const ratings = pgTable('ratings', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id),
  subjectType: text('subject_type').notNull(),
  subjectId: uuid('subject_id').notNull(),
  raterType: text('rater_type').notNull(),
  raterId: uuid('rater_id').notNull(),
  score: integer('score').notNull(),
  review: text('review'),
  visibility: text('visibility').notNull().default('VISIBLE'),
  /** Why a customer gave 3 stars or fewer (modules/ratings/quality.ts RATING_REASONS); reasons outside the driver's control do not lower the driver's score. */
  reasonCode: text('reason_code'),
  /** Cak Ed, 22 Nov 2026 (poin 22): the customer may change a driver rating once, within 7 days of completion. The first answer stays
   * here as history, shown to Admin and Owner only. */
  editedAt: time('edited_at'),
  previousScore: integer('previous_score'),
  previousReview: text('previous_review'),
  previousReasonCode: text('previous_reason_code'),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('ratings_one_per_order_subject').on(t.orderId, t.subjectType, t.raterType),
  index('ratings_subject_index').on(t.subjectType, t.subjectId, t.createdAt),
  check('ratings_score_valid', sql`${t.score} between 1 and 5`),
  check('ratings_subject_valid', sql`${t.subjectType} in ('DRIVER', 'MERCHANT', 'CUSTOMER')`),
  check('ratings_rater_valid', sql`${t.raterType} in ('CUSTOMER', 'DRIVER')`),
  check('ratings_visibility_valid', sql`${t.visibility} in ('VISIBLE', 'HIDDEN')`),
  check('ratings_reason_valid', sql`${t.reasonCode} is null or ${t.reasonCode} in ('DRIVER_LAMBAT', 'DRIVER_KASAR', 'DRIVER_LAINNYA', 'MERCHANT_LAMA', 'CUACA', 'ALAMAT_SALAH', 'ONGKIR')`),
]);

// ---- Module M6: driver balance ledger, deposits and daily close (DATABASE.md §9.6, §13.2) --------

export const BALANCE_ENTRY_TYPES = ['ORDER_COMMISSION', 'DAILY_DUES', 'DAILY_PENALTY', 'DAILY_BPJSTK', 'DAILY_REWARD', 'WEEKLY_ABSENCE_PENALTY', 'DEPOSIT', 'ADJUSTMENT', 'BALANCE_REFUND', 'COLLECTOR_FEE', 'MONTHLY_REWARD', 'PROMO_REIMBURSEMENT', 'KASBON_PAYMENT', 'CASH_ADMIN_FEE'] as const;
const entryTypeList = sql.raw(BALANCE_ENTRY_TYPES.map((type) => "'" + type + "'").join(', '));

/** Append-only. The balance is the sum of the entries; drivers.balance_amount is only a locked running copy. */
export const driverBalanceEntries = pgTable('driver_balance_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  entryType: text('entry_type').notNull(),
  amount: integer('amount').notNull(),
  balanceAfter: integer('balance_after').notNull(),
  businessDate: text('business_date').notNull(),
  orderId: uuid('order_id').references(() => orders.id),
  depositId: uuid('deposit_id'),
  description: text('description').notNull(),
  metadata: jsonb('metadata').notNull().default({}),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  index('driver_balance_driver_time_index').on(t.driverId, t.createdAt),
  // reports/service.ts's setoran() and daily-close.ts's bpjsPaidRows both filter 'entry_type IN (...) AND
  // business_date BETWEEN ...' across ALL drivers (no driver_id predicate), which the driver-led index above
  // can't narrow at all — this scans the whole ever-growing table otherwise (perf audit, 13 Okt 2026).
  index('driver_balance_date_type_index').on(t.businessDate, t.entryType),
  // One commission and one discount give-back per driver of an order. Corrections (ADJUSTMENT) are free to repeat: an order may be corrected more than once.
  uniqueIndex('driver_balance_one_commission_per_order').on(t.orderId, t.entryType, t.driverId).where(sql`${t.orderId} is not null and ${t.entryType} in ('ORDER_COMMISSION', 'PROMO_REIMBURSEMENT', 'CASH_ADMIN_FEE')`),
  uniqueIndex('driver_balance_one_daily_entry').on(t.driverId, t.entryType, t.businessDate).where(sql`${t.entryType} in ('DAILY_DUES', 'DAILY_PENALTY', 'DAILY_BPJSTK', 'DAILY_REWARD')`),
  check('driver_balance_type_valid', sql`${t.entryType} in (${entryTypeList})`),
  check('driver_balance_amount_nonzero', sql`${t.amount} <> 0`),
]);

/** Monthly driver reward (Owner, 15 Nov 2026): one winner per category per calendar month. The winner claims as Saldo or bank transfer; Admin Finance verifies. */
export const MONTHLY_REWARD_STATUSES = ['PENDING_CLAIM', 'CLAIMED', 'PAID', 'REJECTED', 'EXPIRED'] as const;
export const driverMonthlyRewards = pgTable('driver_monthly_rewards', {
  id: uuid('id').primaryKey().defaultRandom(),
  month: text('month').notNull(),
  category: text('category').notNull(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  value: integer('value').notNull(),
  prizeAmount: integer('prize_amount').notNull(),
  status: text('status').notNull().default('PENDING_CLAIM'),
  claimMethod: text('claim_method'),
  claimExpiresAt: time('claim_expires_at').notNull(),
  claimedAt: time('claimed_at'),
  bankName: text('bank_name'),
  bankAccountNumber: text('bank_account_number'),
  bankAccountName: text('bank_account_name'),
  verifiedBy: uuid('verified_by').references(() => users.id),
  verifiedAt: time('verified_at'),
  transferReference: text('transfer_reference'),
  rejectReason: text('reject_reason'),
  expenseId: uuid('expense_id'),
  notifiedAt: time('notified_at'),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('driver_monthly_reward_one_per_category').on(t.month, t.category),
  index('driver_monthly_reward_driver_index').on(t.driverId, t.month),
  check('driver_monthly_reward_category_valid', sql`${t.category} in ('ORDERS', 'FEE', 'MITRA')`),
  check('driver_monthly_reward_status_valid', sql`${t.status} in ('PENDING_CLAIM', 'CLAIMED', 'PAID', 'REJECTED', 'EXPIRED')`),
  check('driver_monthly_reward_method_valid', sql`${t.claimMethod} is null or ${t.claimMethod} in ('SALDO', 'TRANSFER')`),
  check('driver_monthly_reward_prize_positive', sql`${t.prizeAmount} > 0`),
]);

export const driverDeposits = pgTable('driver_deposits', {
  id: uuid('id').primaryKey().defaultRandom(),
  depositNumber: text('deposit_number').notNull().unique(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  /** Uang yang masuk ke saldo. Sama dengan `requestedAmount` sampai admin memverifikasi sebesar uang yang benar-benar masuk (Cak Ed, 29 Des 2026). */
  amount: integer('amount').notNull(),
  /** Nominal yang diminta driver, termasuk kode unik; null = top-up sebelum kode unik ada. */
  requestedAmount: integer('requested_amount'),
  uniqueCode: integer('unique_code'),
  /** Nominal yang terbaca di foto bukti oleh HP driver dan hasil bandingnya; null = tidak diperiksa. Bahan pemeriksaan admin saja. */
  proofAmount: integer('proof_amount'),
  proofCheck: text('proof_check'),
  depositDate: text('deposit_date').notNull(),
  proofAssetId: uuid('proof_asset_id').references(() => fileAssets.id),
  status: text('status').notNull().default('PENDING_REVIEW'),
  note: text('note'),
  submittedAt: time('submitted_at').notNull().defaultNow(),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  /** The HP Cak Ed account the decision was made on; null when the reviewer used their own account. */
  reviewedViaUserId: uuid('reviewed_via_user_id').references(() => users.id),
  reviewedAt: time('reviewed_at'),
  reviewNote: text('review_note'),
  ledgerEntryId: uuid('ledger_entry_id').references(() => driverBalanceEntries.id),
  /** Cara uangnya masuk, dipilih saat verifikasi; null = top-up lama. QRIS baru cair di bank belakangan (finance/qris.ts). */
  channel: text('channel'),
  settledAt: time('settled_at'),
  settledBy: uuid('settled_by').references(() => users.id),
}, (t) => [
  check('driver_deposits_channel_valid', sql`${t.channel} is null or ${t.channel} in ('QRIS', 'TRANSFER')`),
  index('driver_deposits_qris_unsettled_index').on(t.reviewedAt).where(sql`${t.channel} = 'QRIS' and ${t.settledAt} is null`),
  index('driver_deposits_driver_status_index').on(t.driverId, t.status, t.depositDate),
  index('driver_deposits_status_submitted_index').on(t.status, t.submittedAt),
  check('driver_deposits_status_valid', sql`${t.status} in ('PENDING_REVIEW', 'APPROVED', 'REJECTED')`),
  check('driver_deposits_amount_valid', sql`${t.amount} > 0`),
  check('driver_deposits_proof_check_valid', sql`${t.proofCheck} is null or ${t.proofCheck} in ('MATCH', 'DIFFERENT', 'UNREAD')`),
  check('driver_deposits_unique_code_valid', sql`${t.uniqueCode} is null or ${t.uniqueCode} between 1 and 499`),
]);

/** Kode unik top-up yang dipesan driver sebelum membayar (finance/topup-code.ts). */
export const driverTopupCodes = pgTable('driver_topup_codes', {
  id: uuid('id').primaryKey().defaultRandom(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id, { onDelete: 'cascade' }),
  baseAmount: integer('base_amount').notNull(),
  uniqueCode: integer('unique_code').notNull(),
  totalAmount: integer('total_amount').notNull(),
  createdAt: time('created_at').notNull().defaultNow(),
  expiresAt: time('expires_at').notNull(),
  usedAt: time('used_at'),
}, (t) => [
  check('driver_topup_codes_code_valid', sql`${t.uniqueCode} between 1 and 499 and ${t.totalAmount} = ${t.baseAmount} + ${t.uniqueCode}`),
  index('driver_topup_codes_driver_index').on(t.driverId, t.baseAmount),
  index('driver_topup_codes_open_total_index').on(t.totalAmount).where(sql`${t.usedAt} is null`),
]);

/** Company overhead (gaji, sewa, dll.) with no other source in the system — Finance records these manually for Laba Rugi/Neraca/Arus Kas. Assumed paid in cash on `expenseDate`. */
export const operatingExpenses = pgTable('operating_expenses', {
  id: uuid('id').primaryKey().defaultRandom(),
  category: text('category').notNull(),
  amount: integer('amount').notNull(),
  expenseDate: text('expense_date').notNull(),
  /** Tanggal Laba Rugi bila beda dari tanggal bayar (gaji dicatat di bulan kerja, bukan bulan dibayar; Owner 11 Nov 2026). Kosong = sama dengan expense_date. Arus Kas tetap memakai tanggal bayar. */
  accrualDate: text('accrual_date'),
  /** Khusus kategori Setoran Pajak: Masa Pajak (YYYY-MM) yang dilunasi dan NTPN dari Coretax. Kosong untuk pengeluaran lain dan setoran lama. */
  taxPeriod: text('tax_period'),
  taxNtpn: text('tax_ntpn'),
  /** Sumber dana (Cak Ed, 21 Des 2026): UMUM = uang bebas perusahaan, DANA_DENDA = uang denda yang diikat untuk Santunan Driver (Peta Uang). */
  fundSource: text('fund_source').notNull().default('UMUM'),
  description: text('description'),
  createdBy: uuid('created_by').references(() => users.id),
  // VOID (AGENTS.md §8.2): a wrong entry is cancelled with a reason and kept on record; it never counts in reports.
  voidedAt: time('voided_at'),
  voidedBy: uuid('voided_by').references(() => users.id),
  voidReason: text('void_reason'),
  ...timestamps(),
}, (t) => [
  index('operating_expenses_date_index').on(t.expenseDate),
  check('operating_expenses_amount_valid', sql`${t.amount} > 0`),
  check('operating_expenses_fund_source_valid', sql`${t.fundSource} in ('UMUM', 'DANA_DENDA')`),
]);

/** Money that comes in outside the order flow (Owner, 1 Nov 2026): modal (equity, not income), bunga bank and pendapatan lain (income in Laba Rugi). Recorded manually, paid into the Saldo account; a wrong row is VOID-ed with a reason. */
export const otherIncomes = pgTable('other_incomes', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  amount: integer('amount').notNull(),
  incomeDate: text('income_date').notNull(),
  description: text('description'),
  /** IKLAN_BANNER only: the approved Marketplace banner this income came from (one income per banner). */
  bannerSubmissionId: uuid('banner_submission_id').unique(),
  createdBy: uuid('created_by').references(() => users.id),
  voidedAt: time('voided_at'),
  voidedBy: uuid('voided_by').references(() => users.id),
  voidReason: text('void_reason'),
  ...timestamps(),
}, (t) => [
  index('other_incomes_date_index').on(t.incomeDate),
  check('other_incomes_amount_valid', sql`${t.amount} > 0`),
  check('other_incomes_kind_valid', sql`${t.kind} in ('MODAL', 'BUNGA_BANK', 'LAIN', 'IKLAN_BANNER')`),
]);

/**
 * Izin driver (Cak Ed, 22 Nov 2026, poin 13): filed by the driver or Ops Admin, verified by HRD, Admin Finance or Owner. An approved izin
 * cannot be cancelled; its charge checklist (per day: iuran, denda target, BPJSTK, denda bolos) can still be changed by a verifier.
 */
export const driverLeaves = pgTable('driver_leaves', {
  id: uuid('id').primaryKey().defaultRandom(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  reason: text('reason').notNull(),
  startDate: text('start_date').notNull(),
  days: integer('days').notNull(),
  note: text('note').notNull(),
  photoAssetIds: jsonb('photo_asset_ids').notNull(),
  status: text('status').notNull().default('PENDING'),
  submittedBy: uuid('submitted_by').notNull().references(() => users.id),
  submittedByType: text('submitted_by_type').notNull(),
  /** Per day of the izin, which charges still apply: { "2026-11-23": { dues: true, penalty: false, bpjstk: true, absence: false } }. */
  charges: jsonb('charges'),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: time('reviewed_at'),
  reviewNote: text('review_note'),
  ...timestamps(),
}, (t) => [
  index('driver_leaves_driver_index').on(t.driverId, t.startDate),
  index('driver_leaves_status_index').on(t.status, t.createdAt),
  check('driver_leaves_reason_valid', sql`${t.reason} in ('ACARA_KELUARGA', 'SAKIT', 'MUSIBAH')`),
  check('driver_leaves_status_valid', sql`${t.status} in ('PENDING', 'APPROVED', 'REJECTED')`),
  check('driver_leaves_days_valid', sql`${t.days} between 1 and 14`),
  check('driver_leaves_by_valid', sql`${t.submittedByType} in ('DRIVER', 'ADMIN')`),
]);

export const driverFeeRules = pgTable('driver_fee_rules', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  amount: integer('amount').notNull().default(0),
  minOrders: integer('min_orders'),
  minDeliveryTotal: integer('min_delivery_total'),
  /** BPJSTK_DAILY only: once this driver's month-to-date DAILY_BPJSTK total reaches this, daily charging stops for the rest of the month. Null/0 = uncapped. */
  monthlyCap: integer('monthly_cap'),
  status: text('status').notNull().default('ACTIVE'),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: time('updated_at').notNull().defaultNow(),
}, (t) => [
  check('driver_fee_rules_code_valid', sql`${t.code} in ('DAILY_DUES', 'DAILY_PENALTY', 'BPJSTK_DAILY', 'WEEKLY_ABSENCE_PENALTY')`),
  check('driver_fee_rules_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('driver_fee_rules_amount_valid', sql`${t.amount} >= 0`),
]);

export const driverRewardLevels = pgTable('driver_reward_levels', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  minOrders: integer('min_orders').notNull().default(0),
  minDeliveryTotal: integer('min_delivery_total').notNull().default(0),
  rewardPercent: numeric('reward_percent', { precision: 5, scale: 2 }).notNull(),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [check('driver_reward_levels_percent_valid', sql`${t.rewardPercent} between 0 and 100`), check('driver_reward_levels_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`)]);

export const dailyCloseRuns = pgTable('daily_close_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessDate: text('business_date').notNull().unique(),
  status: text('status').notNull(),
  trigger: text('trigger').notNull(),
  summary: jsonb('summary').notNull().default({}),
  startedAt: time('started_at').notNull().defaultNow(),
  finishedAt: time('finished_at'),
  runBy: uuid('run_by').references(() => users.id),
}, (t) => [check('daily_close_status_valid', sql`${t.status} in ('RUNNING', 'COMPLETED', 'FAILED')`)]);

/** Weekly ON BID attendance close (Owner, 11 Okt 2026): runs every Sunday 23:59 WIB alongside the daily close.
 * `weekStart` is the Monday of the week just evaluated, so one row covers one Senin-Sabtu window. */
export const driverWeeklyCloseRuns = pgTable('driver_weekly_close_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  weekStart: text('week_start').notNull().unique(),
  status: text('status').notNull(),
  trigger: text('trigger').notNull(),
  summary: jsonb('summary').notNull().default({}),
  startedAt: time('started_at').notNull().defaultNow(),
  finishedAt: time('finished_at'),
  runBy: uuid('run_by').references(() => users.id),
}, (t) => [check('driver_weekly_close_status_valid', sql`${t.status} in ('RUNNING', 'COMPLETED', 'FAILED')`)]);

// ---- Module M7: driver profile change requests (every self-service change needs admin verification) -----

export const driverChangeRequests = pgTable('driver_change_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  categories: text('categories').notNull(),
  changes: jsonb('changes').notNull(),
  before: jsonb('before').notNull(),
  status: text('status').notNull().default('PENDING'),
  submittedAt: time('submitted_at').notNull().defaultNow(),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: time('reviewed_at'),
  reviewNote: text('review_note'),
}, (t) => [
  index('driver_change_status_index').on(t.status, t.submittedAt),
  uniqueIndex('driver_change_one_pending').on(t.driverId).where(sql`${t.status} = 'PENDING'`),
  check('driver_change_status_valid', sql`${t.status} in ('PENDING', 'APPROVED', 'REJECTED')`),
]);

// ---- Module M8: bank-transfer claims (customer paid Cak Ed, Finance pays the driver) --------------------

export const transferClaims = pgTable('transfer_claims', {
  id: uuid('id').primaryKey().defaultRandom(),
  claimNumber: text('claim_number').notNull().unique(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  status: text('status').notNull().default('SUBMITTED'),
  totalAmount: integer('total_amount').notNull(),
  items: jsonb('items').notNull(),
  submittedAt: time('submitted_at').notNull().defaultNow(),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: time('reviewed_at'),
  reviewNote: text('review_note'),
  payProofAssetId: uuid('pay_proof_asset_id').references(() => fileAssets.id),
  /** Which company bank actually received the customer's transfer, per Finance's own bank-statement check — set only when paying out. */
  accountId: uuid('account_id').references(() => companyAccounts.id),
}, (t) => [
  index('transfer_claims_driver_index').on(t.driverId, t.submittedAt),
  index('transfer_claims_status_index').on(t.status, t.submittedAt),
  check('transfer_claims_status_valid', sql`${t.status} in ('SUBMITTED', 'PAID_OUT', 'REJECTED')`),
  check('transfer_claims_amount_valid', sql`${t.totalAmount} > 0`),
]);

/** Owner, 12 Okt 2026: a driver resigning can request their remaining saldo back; Admin Keuangan must verify with
 * transfer proof before the balance is paid out and the account deactivated. `amount` is the balance snapshot shown
 * to the driver at submission; `paidAmount` is what was actually paid out (the live balance at approval time). */
export const driverRefundRequests = pgTable('driver_refund_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestNumber: text('request_number').notNull().unique(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  status: text('status').notNull().default('SUBMITTED'),
  amount: integer('amount').notNull(),
  reason: text('reason'),
  submittedAt: time('submitted_at').notNull().defaultNow(),
  cancelledAt: time('cancelled_at'),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: time('reviewed_at'),
  reviewNote: text('review_note'),
  payProofAssetId: uuid('pay_proof_asset_id').references(() => fileAssets.id),
  paidAmount: integer('paid_amount'),
}, (t) => [
  index('driver_refund_requests_driver_index').on(t.driverId, t.submittedAt),
  index('driver_refund_requests_status_index').on(t.status, t.submittedAt),
  uniqueIndex('driver_refund_requests_one_pending').on(t.driverId).where(sql`${t.status} = 'SUBMITTED'`),
  check('driver_refund_requests_status_valid', sql`${t.status} in ('SUBMITTED', 'CANCELLED', 'APPROVED', 'REJECTED')`),
  check('driver_refund_requests_amount_valid', sql`${t.amount} > 0`),
]);

// ---- Module M10b: Admin Ops staff attendance and payroll (Owner, 12 Okt 2026) -----------------------------

/** Daily wage per staff member (Admin Ops). Owner-only (sensitive compensation data), set/changed via the same
 * elevated staff-account path as account creation. "Insentif" is deliberately NOT stored here — the Owner wants it
 * entered manually each time a payroll slip is generated, since it varies period to period. */
export const staffProfiles = pgTable('staff_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id).unique(),
  dailyRate: integer('daily_rate').notNull().default(0),
  // Owner, 25 Okt 2026: Admin Finance and Owner are paid a fixed monthly quota that is drawn in instalments, not
  // from attendance. 0 means the person is not on a quota.
  monthlyQuota: integer('monthly_quota').notNull().default(0),
  // Owner, 2 Nov 2026: HRD is paid a fixed monthly Gaji Pokok plus an incentive of `incentiveBps` (basis points,
  // 300 = 3%) of the month's total driver commission. Only meaningful for HRD accounts.
  baseSalary: integer('base_salary').notNull().default(700_000),
  incentiveBps: integer('incentive_bps').notNull().default(300),
  // Owner, 2 Nov 2026: total BPJSTK contribution per month for OPS Admin, HRD, OPS Finance and Owner (Rp28.400 now).
  // The company bears `bpjstkCompanyBps` of it (6000 = 60%); the rest is deducted from the salary. The Owner's is
  // always borne in full by the company.
  bpjstkMonthly: integer('bpjstk_monthly').notNull().default(28_400),
  bpjstkCompanyBps: integer('bpjstk_company_bps').notNull().default(6000),
  ...timestamps(),
}, (t) => [check('staff_profiles_daily_rate_valid', sql`${t.dailyRate} >= 0`), check('staff_profiles_monthly_quota_valid', sql`${t.monthlyQuota} >= 0`),
  check('staff_profiles_hrd_pay_valid', sql`${t.baseSalary} >= 0 and ${t.incentiveBps} between 0 and 10000 and ${t.bpjstkMonthly} >= 0 and ${t.bpjstkCompanyBps} between 0 and 10000`)]);

/** Company-paid BPJSTK for one staff member and month (Owner, 2 Nov 2026). Posts an OPERATING_EXPENSE (category
 * "BPJSTK Staf") + Saldo OUT; a wrong row is VOID-ed, never deleted (AGENTS.md §8.2). */
export const staffBpjstkPayments = pgTable('staff_bpjstk_payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id),
  periodMonth: text('period_month').notNull(),
  amount: integer('amount').notNull(),
  // The part deducted from the person's salary (amount - employeeShare is the company's cost).
  employeeShare: integer('employee_share').notNull().default(0),
  paidOn: text('paid_on').notNull(),
  expenseId: uuid('expense_id').references(() => operatingExpenses.id),
  createdBy: uuid('created_by').references(() => users.id),
  voidedAt: time('voided_at'),
  voidedBy: uuid('voided_by').references(() => users.id),
  voidReason: text('void_reason'),
  ...timestamps(),
}, (t) => [
  uniqueIndex('staff_bpjstk_user_period_active_unique').on(t.userId, t.periodMonth).where(sql`${t.voidedAt} is null`),
  check('staff_bpjstk_amount_valid', sql`${t.amount} > 0`),
]);

/** One instalment drawn against a person's monthly salary quota (Owner, 25 Okt 2026). Like a paid payroll slip it
 * posts an OPERATING_EXPENSE ("Gaji") and a Saldo OUT; a wrong row is VOID-ed, never deleted (AGENTS.md §8.2). */
export const salaryWithdrawals = pgTable('salary_withdrawals', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id),
  periodMonth: text('period_month').notNull(),
  amount: integer('amount').notNull(),
  withdrawnOn: text('withdrawn_on').notNull(),
  note: text('note'),
  expenseId: uuid('expense_id').references(() => operatingExpenses.id),
  createdBy: uuid('created_by').references(() => users.id),
  voidedAt: time('voided_at'),
  voidedBy: uuid('voided_by').references(() => users.id),
  voidReason: text('void_reason'),
  ...timestamps(),
}, (t) => [
  index('salary_withdrawals_user_period_index').on(t.userId, t.periodMonth),
  check('salary_withdrawals_amount_valid', sql`${t.amount} > 0`),
]);

/** Simple clock-in/clock-out for Admin Ops — no photo/geofence (Owner, 12 Okt 2026: office staff, not field Driver). */
export const staffAttendance = pgTable('staff_attendance', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id),
  attendanceType: text('attendance_type').notNull(),
  businessDate: text('business_date').notNull(),
  occurredAt: time('occurred_at').notNull().defaultNow(),
  // Where the button was pressed, filled while Lokasi Kantor is set (Cak Ed, 27 Des 2026).
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  accuracyM: integer('accuracy_m'),
  distanceM: integer('distance_m'),
}, (t) => [
  index('staff_attendance_user_date_index').on(t.userId, t.businessDate),
  uniqueIndex('staff_attendance_once_per_type_day').on(t.userId, t.businessDate, t.attendanceType),
  check('staff_attendance_type_valid', sql`${t.attendanceType} in ('CHECK_IN', 'CHECK_OUT')`),
]);

/** Which admin is on duty on HP Cak Ed (Cak Ed, 23 Des 2026): opened with that admin's own PIN, closed by Ganti or by the shift report. */
export const staffDutySessions = pgTable('staff_duty_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  phoneUserId: uuid('phone_user_id').notNull().references(() => users.id),
  /** The sign-in on the phone. No foreign key: this row is the record of who was on duty and outlives the session. */
  sessionId: uuid('session_id').notNull(),
  staffUserId: uuid('staff_user_id').notNull().references(() => users.id),
  businessDate: text('business_date').notNull(),
  startedAt: time('started_at').notNull().defaultNow(),
  endedAt: time('ended_at'),
}, (t) => [
  uniqueIndex('staff_duty_sessions_one_open').on(t.sessionId).where(sql`${t.endedAt} is null`),
  index('staff_duty_sessions_staff_date_index').on(t.staffUserId, t.businessDate),
]);

/** Mandatory end-of-shift report (Owner, 12 Okt 2026): checkout only succeeds once it exists; written on HP Cak Ed, or together with the checkout while that phone is not in use. */
export const staffShiftReports = pgTable('staff_shift_reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id),
  businessDate: text('business_date').notNull(),
  rejectedOrderCount: integer('rejected_order_count').notNull().default(0),
  pendingOrderCount: integer('pending_order_count').notNull().default(0),
  /** WhatsApp-style shift report fields that the web has no data for (Cak Ed, 13 Nov 2026): contacts saved on the phone, and cancels from a Friday-prayer break or a sudden (tbtb) cause. */
  savedContactCount: integer('saved_contact_count').notNull().default(0),
  cancelBreakCount: integer('cancel_break_count').notNull().default(0),
  cancelSuddenCount: integer('cancel_sudden_count').notNull().default(0),
  /** Cancels grouped by the reason the Admin Ops picked, [{ reason, count }] (Cak Ed, 15 Nov 2026); supersedes the two fixed columns above, kept for reports saved before. */
  cancelItems: jsonb('cancel_items').$type<{ reason: string; count: number }[]>().notNull().default([]),
  shiftStartedAt: time('shift_started_at'),
  submittedAt: time('submitted_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('staff_shift_reports_once_per_day').on(t.userId, t.businessDate),
  index('staff_shift_reports_date_index').on(t.businessDate),
  check('staff_shift_reports_counts_valid', sql`${t.rejectedOrderCount} >= 0 and ${t.pendingOrderCount} >= 0`),
]);

/** Zero or more complaint tickets attached to a shift report, so Owner can monitor what happened that shift
 * (Owner, 12 Okt 2026). `status` can still be updated after the shift ends, since a complaint is often not resolved
 * by checkout time. */
export const staffShiftComplaints = pgTable('staff_shift_complaints', {
  id: uuid('id').primaryKey().defaultRandom(),
  shiftReportId: uuid('shift_report_id').notNull().references(() => staffShiftReports.id),
  reason: text('reason').notNull(),
  customerId: uuid('customer_id').references(() => customers.id),
  driverId: uuid('driver_id').references(() => drivers.id),
  orderId: uuid('order_id').references(() => orders.id),
  /** Who the complaint is about: DRIVER, ADMIN (then `adminId` is the admin on duty who reported it) or SYSTEM (Cak Ed, 23 Des 2026). */
  target: text('target'),
  adminId: uuid('admin_id').references(() => users.id),
  evidenceAssetId: uuid('evidence_asset_id').notNull().references(() => fileAssets.id),
  resolutionAssetId: uuid('resolution_asset_id').references(() => fileAssets.id),
  status: text('status').notNull().default('PROSES'),
  resolvedBy: uuid('resolved_by').references(() => users.id),
  resolvedAt: time('resolved_at'),
  ...timestamps(),
}, (t) => [
  index('staff_shift_complaints_report_index').on(t.shiftReportId),
  index('staff_shift_complaints_status_index').on(t.status),
  check('staff_shift_complaints_status_valid', sql`${t.status} in ('PROSES', 'CLEAR')`),
  check('staff_shift_complaints_target_valid', sql`${t.target} is null or ${t.target} in ('DRIVER', 'ADMIN', 'SYSTEM')`),
]);

/** One slip per staff per calendar month (Owner, 12 Okt 2026): base = attendance days that month x dailyRate
 * (snapshotted at generation time), plus a manually-entered Insentif. DRAFT can be regenerated freely (no cash
 * moved yet); marking PAID posts an OPERATING_EXPENSE ("Gaji") the same way admin-entered expenses do, debiting the
 * Saldo account; a wrong PAID slip is VOID-ed (never deleted — AGENTS.md §8.2), reversing that same posting. */
export const payrollSlips = pgTable('payroll_slips', {
  id: uuid('id').primaryKey().defaultRandom(),
  slipNumber: text('slip_number').notNull().unique(),
  userId: uuid('user_id').notNull().references(() => users.id),
  periodMonth: text('period_month').notNull(),
  attendanceDays: integer('attendance_days').notNull(),
  dailyRate: integer('daily_rate').notNull(),
  baseAmount: integer('base_amount').notNull(),
  incentiveAmount: integer('incentive_amount').notNull().default(0),
  // HRD slips only: the month's total driver commission the incentive was computed from (snapshot; null otherwise).
  commissionBase: integer('commission_base'),
  // Employee share of BPJSTK withheld from this slip (Owner, 2 Nov 2026); totalAmount is already net of it.
  bpjstkDeduction: integer('bpjstk_deduction').notNull().default(0),
  // Admin OPS only (Cak Ed, 23 Des 2026), snapshotted from attendance and orders; totalAmount includes them.
  lateDeduction: integer('late_deduction').notNull().default(0),
  overtimeAmount: integer('overtime_amount').notNull().default(0),
  orderIncentiveAmount: integer('order_incentive_amount').notNull().default(0),
  dayDetails: jsonb('day_details').notNull().default([]),
  // Kasbon repaid from this salary (Cak Ed, 23 Des 2026); totalAmount is already net of it.
  kasbonDeduction: integer('kasbon_deduction').notNull().default(0),
  totalAmount: integer('total_amount').notNull(),
  status: text('status').notNull().default('DRAFT'),
  note: text('note'),
  expenseId: uuid('expense_id').references(() => operatingExpenses.id),
  payProofAssetId: uuid('pay_proof_asset_id').references(() => fileAssets.id),
  paidAt: time('paid_at'),
  paidBy: uuid('paid_by').references(() => users.id),
  generatedBy: uuid('generated_by').references(() => users.id),
  voidedAt: time('voided_at'),
  voidedBy: uuid('voided_by').references(() => users.id),
  voidReason: text('void_reason'),
  ...timestamps(),
}, (t) => [
  uniqueIndex('payroll_slips_user_period_active_unique').on(t.userId, t.periodMonth).where(sql`${t.status} != 'VOID'`),
  index('payroll_slips_status_index').on(t.status, t.periodMonth),
  check('payroll_slips_status_valid', sql`${t.status} in ('DRAFT', 'PAID', 'VOID')`),
  check('payroll_slips_amounts_valid', sql`${t.attendanceDays} >= 0 and ${t.dailyRate} >= 0 and ${t.baseAmount} >= 0 and ${t.incentiveAmount} >= 0 and ${t.totalAmount} >= 0`),
]);

// ---- Module M11: company bank accounts (real cash ledger, separate from driver wallets) -----------------

/**
 * SALDO: the one account driver top-ups land in and operating expenses are paid from — the company's real cash.
 * PASS_THROUGH: accounts customers transfer into for BANK_TRANSFER orders; money only sits there until a driver's
 * Klaim TF is paid out from the same account, so it never becomes company revenue or expense.
 */
export const companyAccounts = pgTable('company_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  bankName: text('bank_name'),
  accountNumber: text('account_number'),
  /** Atas nama pemilik rekening, untuk mencocokkan bukti transfer pelanggan (Klaim TF). */
  accountHolder: text('account_holder'),
  openingBalance: integer('opening_balance').notNull().default(0),
  /** Tanggal saldo awal (YYYY-MM-DD) untuk jurnal Modal; kosong = tanggal rekening dibuat. Rilis resmi: 2027-01-01. */
  openingDate: text('opening_date'),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [
  check('company_accounts_type_valid', sql`${t.type} in ('SALDO', 'PASS_THROUGH')`),
  check('company_accounts_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
]);

export const accountTransactions = pgTable('account_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull().references(() => companyAccounts.id),
  direction: text('direction').notNull(),
  amount: integer('amount').notNull(),
  source: text('source').notNull(),
  referenceId: uuid('reference_id'),
  businessDate: text('business_date').notNull(),
  description: text('description'),
  /** MANUAL only (audit B1, Owner 12 Nov 2026): PRIVE (owner withdrawal) or SELISIH (bank difference / wrong entry). Null = an old, untyped correction. */
  kind: text('kind'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  check('account_transactions_kind_valid', sql`${t.kind} is null or ${t.kind} in ('PRIVE', 'SELISIH')`),
  index('account_transactions_account_index').on(t.accountId, t.businessDate),
  check('account_transactions_direction_valid', sql`${t.direction} in ('IN', 'OUT')`),
  check('account_transactions_amount_valid', sql`${t.amount} > 0`),
  check('account_transactions_source_valid', sql`${t.source} in ('OPENING_BALANCE', 'DRIVER_DEPOSIT', 'OPERATING_EXPENSE', 'OPERATING_EXPENSE_REVERSAL', 'CLAIM_RECEIVED', 'CLAIM_PAYOUT', 'DRIVER_REFUND', 'MANUAL', 'OTHER_INCOME', 'OTHER_INCOME_REVERSAL', 'STAFF_KASBON', 'DRIVER_KASBON')`),
]);

/** Owner, 12 Okt 2026: Admin Keuangan periodically enters the REAL bank balance so the computed ledger balance
 * (`cashBalanceAsOf`) can be crosschecked against it — the system never had an external check before this. A row is
 * a point-in-time snapshot (ledger balance at that moment vs. what Admin counted/saw in the bank); it does not
 * mutate the ledger itself, it only records the comparison for audit history. */
export const accountReconciliations = pgTable('account_reconciliations', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull().references(() => companyAccounts.id),
  businessDate: text('business_date').notNull(),
  ledgerBalance: integer('ledger_balance').notNull(),
  actualBalance: integer('actual_balance').notNull(),
  difference: integer('difference').notNull(),
  pendingTopupAmount: integer('pending_topup_amount').notNull().default(0),
  qrisUnsettledAmount: integer('qris_unsettled_amount').notNull().default(0),
  note: text('note'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  index('account_reconciliations_account_index').on(t.accountId, t.businessDate),
]);

// ---- Module M9: catalog (outlets, products), rating configuration, application settings ---------------

export const outlets = pgTable('outlets', {
  id: uuid('id').primaryKey().defaultRandom(),
  areaId: uuid('area_id').notNull().references(() => areas.id),
  name: text('name').notNull(),
  nameNormalized: text('name_normalized').notNull(),
  serviceFamily: text('service_family'),
  address: text('address').notNull(),
  latitude: numeric('latitude', { precision: 9, scale: 6 }),
  longitude: numeric('longitude', { precision: 9, scale: 6 }),
  mapsUrl: text('maps_url'),
  regionName: text('region_name'),
  /** WhatsApp the outlet uses to receive orders from drivers; optional (Owner, 21 Okt 2026). */
  whatsappNumber: text('whatsapp_number'),
  /** The owner's / person in charge's own number, kept for a later acquisition of this outlet by its owner; optional. */
  ownerWhatsapp: text('owner_whatsapp'),
  /** Jam operasional in WIB, HH:MM 24 hours ("24:00" closes at midnight). Both null = not filled yet. */
  openTime: text('open_time'),
  closeTime: text('close_time'),
  frontPhotoAssetId: uuid('front_photo_asset_id').references(() => fileAssets.id),
  menuPhotoAssetId: uuid('menu_photo_asset_id').references(() => fileAssets.id),
  /** Set when the owner registers as a Merchant and an Admin confirms this outlet is theirs (outlet acquisition foundation, Owner 21 Okt 2026). */
  claimedMerchantId: uuid('claimed_merchant_id').references(() => merchants.id),
  claimedAt: time('claimed_at'),
  /** Who first put the outlet in the master (Cak Ed, 22 Nov 2026, poin 24): the driver's stamp, or the admin's user. */
  createdByUserId: uuid('created_by_user_id').references(() => users.id),
  createdByDriverId: uuid('created_by_driver_id').references(() => drivers.id),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [
  uniqueIndex('outlets_area_name_unique').on(t.areaId, t.nameNormalized).where(sql`${t.deletedAt} is null`),
  index('outlets_area_status_index').on(t.areaId, t.status),
  index('outlets_name_trgm_index').using('gin', t.name.op('gin_trgm_ops')),
  index('outlets_address_trgm_index').using('gin', t.address.op('gin_trgm_ops')),
  check('outlets_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('outlets_hours_valid', sql`(${t.openTime} is null and ${t.closeTime} is null) or (${t.openTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.closeTime} ~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$')`),
  index('outlets_claimed_merchant_index').on(t.claimedMerchantId).where(sql`${t.claimedMerchantId} is not null`),
]);

/** Riwayat perubahan outlet (Cak Ed, 22 Nov 2026, poin 24): every creation and change of an outlet, with the driver or staff who made it. */
export const outletChanges = pgTable('outlet_changes', {
  id: uuid('id').primaryKey().defaultRandom(),
  outletId: uuid('outlet_id').notNull().references(() => outlets.id),
  actorUserId: uuid('actor_user_id').references(() => users.id),
  actorDriverId: uuid('actor_driver_id').references(() => drivers.id),
  action: text('action').notNull(),
  before: jsonb('before'),
  after: jsonb('after'),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  index('outlet_changes_outlet_index').on(t.outletId, t.createdAt),
  check('outlet_changes_action_valid', sql`${t.action} in ('CREATED', 'UPDATED')`),
]);

/** Outlet data a designated collector driver submitted in the field; an Admin approves it into `outlets` (poin 23). `feeAmount` is the collector's fee at submission time. */
export const outletSubmissions = pgTable('outlet_submissions', {
  id: uuid('id').primaryKey().defaultRandom(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  areaId: uuid('area_id').notNull().references(() => areas.id),
  name: text('name').notNull(),
  serviceFamily: text('service_family').notNull(),
  address: text('address').notNull(),
  latitude: numeric('latitude', { precision: 9, scale: 6 }).notNull(),
  longitude: numeric('longitude', { precision: 9, scale: 6 }).notNull(),
  whatsappNumber: text('whatsapp_number'),
  ownerWhatsapp: text('owner_whatsapp'),
  openTime: text('open_time'),
  closeTime: text('close_time'),
  regionName: text('region_name').notNull(),
  frontPhotoAssetId: uuid('front_photo_asset_id').notNull().references(() => fileAssets.id),
  menuPhotoAssetId: uuid('menu_photo_asset_id').references(() => fileAssets.id),
  status: text('status').notNull().default('SUBMITTED'),
  feeAmount: integer('fee_amount').notNull().default(0),
  outletId: uuid('outlet_id').references(() => outlets.id),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: time('reviewed_at'),
  reviewNote: text('review_note'),
  submittedAt: time('submitted_at').notNull().defaultNow(),
}, (t) => [
  index('outlet_submissions_driver_index').on(t.driverId, t.submittedAt),
  index('outlet_submissions_status_index').on(t.status, t.submittedAt),
  check('outlet_submissions_status_valid', sql`${t.status} in ('SUBMITTED', 'APPROVED', 'REJECTED')`),
  check('outlet_submissions_family_valid', sql`${t.serviceFamily} in ('FOOD', 'SHOP')`),
  check('outlet_submissions_fee_valid', sql`${t.feeAmount} >= 0`),
]);

export const products = pgTable('products', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  nameNormalized: text('name_normalized').notNull(),
  productType: text('product_type').notNull().default('GOODS'),
  category: text('category'),
  sku: text('sku'),
  unit: text('unit').notNull().default('Pcs'),
  price: integer('price').notNull(),
  description: text('description'),
  status: text('status').notNull().default('ACTIVE'),
  sortOrder: integer('sort_order').notNull().default(0),
  ...timestamps(),
}, (t) => [
  uniqueIndex('products_name_unique').on(t.nameNormalized).where(sql`${t.deletedAt} is null`),
  index('products_name_trgm_index').using('gin', t.name.op('gin_trgm_ops')),
  index('products_sku_trgm_index').using('gin', t.sku.op('gin_trgm_ops')),
  check('products_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('products_type_valid', sql`${t.productType} in ('FOOD', 'DRINK', 'GOODS', 'SERVICE')`),
  check('products_price_valid', sql`${t.price} >= 0`),
]);

export const orderItems = pgTable('order_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id),
  productId: uuid('product_id').references(() => products.id),
  nameSnapshot: text('name_snapshot').notNull(),
  productType: text('product_type').notNull(),
  quantity: integer('quantity').notNull(),
  // Satuan of a purchase row (Porsi/Pcs/Box/...), entered per outlet at pickup (Owner, 6 Okt 2026).
  unit: text('unit'),
  // Which service of a mixed order this purchase belongs to; null = the order's own service (Owner, 21 Okt 2026).
  serviceCode: text('service_code'),
  // Marketplace rows (Cak Ed, 22 Des 2026): the product, what the customer asked for (variant + choices) and the note, kept apart so the
  // Merchant can read one product with several requests. name_snapshot stays the full text for the Driver and the invoice.
  productName: text('product_name'),
  requests: jsonb('requests').$type<string[]>(),
  note: text('note'),
  unitPrice: integer('unit_price').notNull(),
  subtotal: integer('subtotal').notNull(),
}, (t) => [index('order_items_order_index').on(t.orderId), check('order_items_qty_valid', sql`${t.quantity} > 0 and ${t.unitPrice} >= 0`)]);

/** The driver's Ed Send "Validasi Barang" record: camera photo beside the motorbike, size class, dimensions and weight. */
export const orderItemChecks = pgTable('order_item_checks', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id),
  photoAssetId: uuid('photo_asset_id').notNull().references(() => fileAssets.id),
  sizeClass: text('size_class').notNull(),
  lengthCm: numeric('length_cm', { precision: 6, scale: 1 }).notNull(),
  widthCm: numeric('width_cm', { precision: 6, scale: 1 }).notNull(),
  heightCm: numeric('height_cm', { precision: 6, scale: 1 }).notNull(),
  weightKg: numeric('weight_kg', { precision: 6, scale: 1 }).notNull(),
  volumetricKg: numeric('volumetric_kg', { precision: 8, scale: 2 }).notNull(),
  dimensionCharge: integer('dimension_charge').notNull(),
  weightCharge: integer('weight_charge').notNull(),
  chargeAmount: integer('charge_amount').notNull(),
  /** The share of the ongkir this check may also charge (largest ratio of the tiers it fell in); the final charge is max(chargeAmount, ratio x ongkir). */
  ratioPercent: numeric('ratio_percent', { precision: 5, scale: 2 }).notNull().default('0'),
  /** Ed Send with several recipients: the Validasi Barang of recipient N (0 is the first recipient). */
  recipientIndex: integer('recipient_index').notNull().default(0),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('order_item_checks_order_recipient_unique').on(t.orderId, t.recipientIndex),
  check('order_item_checks_size_valid', sql`${t.sizeClass} in ('KECIL', 'SEDANG', 'BESAR')`),
]);

export const ratingConfigs = pgTable('rating_configs', {
  id: uuid('id').primaryKey().defaultRandom(),
  periodDays: integer('period_days').notNull().default(30),
  weightCustomer: integer('weight_customer').notNull().default(40),
  weightPerformance: integer('weight_performance').notNull().default(35),
  weightProfessional: integer('weight_professional').notNull().default(25),
  targetOnBidDays: integer('target_on_bid_days').notNull().default(20),
  targetOrders: integer('target_orders').notNull().default(150),
  status: text('status').notNull().default('ACTIVE'),
  updatedAt: time('updated_at').notNull().defaultNow(),
}, (t) => [
  check('rating_config_values_valid', sql`${t.periodDays} between 7 and 365 and ${t.weightCustomer} >= 0 and ${t.weightPerformance} >= 0 and ${t.weightProfessional} >= 0 and ${t.targetOnBidDays} >= 1 and ${t.targetOrders} >= 1`),
  check('rating_config_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
]);

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: time('updated_at').notNull().defaultNow(),
});

// ---- Module M11: AI order parser audit log (no chat text is stored, only outcome metadata) ---------------

export const aiParserLogs = pgTable('ai_parser_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorId: uuid('actor_id').references(() => users.id),
  requestId: text('request_id').notNull(),
  model: text('model').notNull(),
  status: text('status').notNull(),
  errorCode: text('error_code'),
  serviceDetected: text('service_detected'),
  confidence: numeric('confidence', { precision: 3, scale: 2 }),
  textLength: integer('text_length').notNull(),
  matches: jsonb('matches').notNull().default({}),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [index('ai_parser_logs_created_index').on(t.createdAt), check('ai_parser_status_valid', sql`${t.status} in ('OK', 'ERROR')`)]);

// ---- Module M12: notification outbox (transactional: a message is queued in the same transaction as the event) ----

/** Owner-edited text of the automatic customer WhatsApp messages; the code is the template name (Owner, 6 Okt 2026). */
/** API keys for non-human readers (Hermes). Only a SHA-256 hash is stored; the key is shown once. Owner, 6 Okt 2026. */
export const serviceApiKeys = pgTable('service_api_keys', {
  id: uuid('id').primaryKey().defaultRandom(), name: text('name').notNull(), keyHash: text('key_hash').notNull().unique(), roleCode: text('role_code').notNull(),
  createdAt: time('created_at').notNull().defaultNow(), expiresAt: time('expires_at').notNull(), revokedAt: time('revoked_at'),
  dailyQuota: integer('daily_quota').notNull(), usageDate: text('usage_date'), usageCount: integer('usage_count').notNull().default(0), lastUsedAt: time('last_used_at'),
  createdBy: uuid('created_by').references(() => users.id),
});

export const messageTemplates = pgTable('message_templates', {
  code: text('code').primaryKey(), body: text('body').notNull(), updatedAt: time('updated_at').notNull().defaultNow(), updatedBy: uuid('updated_by').references(() => users.id),
});
export const notificationOutbox = pgTable('notification_outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  /** WhatsApp: a phone number. Push: 'user:<uuid>' or 'order:<uuid>', resolved against push_subscriptions by the worker. */
  recipient: text('recipient').notNull(),
  channel: text('channel').notNull().default('WHATSAPP'),
  /** Cleared once the message is sent or given up, so links and names do not linger in the database. */
  body: text('body').notNull(),
  dedupeKey: text('dedupe_key').notNull().unique(),
  entityType: text('entity_type'),
  entityId: uuid('entity_id'),
  status: text('status').notNull().default('PENDING'),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: time('next_attempt_at').notNull().defaultNow(),
  expiresAt: time('expires_at').notNull(),
  sentAt: time('sent_at'),
  lastError: text('last_error'),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  index('notification_outbox_due_index').on(t.status, t.nextAttemptAt),
  index('notification_outbox_created_index').on(t.createdAt),
  check('notification_outbox_status_valid', sql`${t.status} in ('PENDING', 'SENT', 'FAILED', 'EXPIRED')`),
  check('notification_outbox_channel_valid', sql`${t.channel} in ('WHATSAPP', 'PUSH')`),
]);

/** Web Push endpoints. Polymorphic like file_assets.ownerType/ownerId: 'USER' keys a driver/admin by users.id, 'ORDER' keys an anonymous portal visitor by orders.id (no customer account exists to key on instead). */
export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerType: text('owner_type').notNull(),
  ownerId: uuid('owner_id').notNull(),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  userAgent: text('user_agent'),
  createdAt: time('created_at').notNull().defaultNow(),
  lastSeenAt: time('last_seen_at').notNull().defaultNow(),
  revokedAt: time('revoked_at'),
}, (t) => [
  index('push_subscriptions_owner_index').on(t.ownerType, t.ownerId).where(sql`${t.revokedAt} is null`),
  check('push_subscriptions_owner_type_valid', sql`${t.ownerType} in ('USER', 'ORDER')`),
]);

// ---- Module M13: Merchant portal and marketplace catalog (DATABASE.md §8) -------------------------------
// New tables, deliberately separate from the pre-existing `outlets`/`products` (those stay reserved for the
// Driver self-input order form and are not linked to a Merchant). Phase 1 of the Merchant portal is a single
// owner account per merchant (no staff yet) — `merchant_staff` is created now so inviting staff later is an
// additive row, not a schema migration, but nothing writes to it until that feature ships.

/** Kategori usaha Merchant per jenis (FOOD atau SHOP), dikelola Owner di master data (Owner, 5 Okt 2026). */
export const merchantCategories = pgTable('merchant_categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchantType: text('merchant_type').notNull(),
  name: text('name').notNull(),
  status: text('status').notNull().default('ACTIVE'),
  sortOrder: integer('sort_order').notNull().default(0),
  ...timestamps(),
}, (t) => [
  uniqueIndex('merchant_categories_type_name_unique').on(t.merchantType, t.name).where(sql`${t.deletedAt} is null`),
  check('merchant_categories_type_valid', sql`${t.merchantType} in ('FOOD', 'SHOP')`),
  check('merchant_categories_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
]);

export const merchants = pgTable('merchants', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** PPN is per merchant, not per product; true only with proof reviewed by an Admin (Cak Ed, 1 Des 2026). */
  vatRegistered: boolean('vat_registered').notNull().default(false),
  vatProofAssetId: uuid('vat_proof_asset_id').references(() => fileAssets.id),
  ownerId: uuid('owner_id').notNull().references(() => users.id).unique(),
  name: text('name').notNull(),
  nameNormalized: text('name_normalized').notNull(),
  slug: text('slug').notNull(),
  merchantType: text('merchant_type').notNull(),
  logoAssetId: uuid('logo_asset_id').references(() => fileAssets.id),
  // Foto depan outlet: shown as the store's cover on the Marketplace and helps the Driver find the place (Owner, 5 Okt 2026).
  frontPhotoAssetId: uuid('front_photo_asset_id').references(() => fileAssets.id),
  categoryId: uuid('category_id').references(() => merchantCategories.id),
  latitude: numeric('latitude', { precision: 9, scale: 6 }),
  longitude: numeric('longitude', { precision: 9, scale: 6 }),
  contactReference: text('contact_reference'),
  status: text('status').notNull().default('ACTIVE'),
  verificationStatus: text('verification_status').notNull().default('PENDING'),
  areaId: uuid('area_id').notNull().references(() => areas.id),
  // Same shape as drivers.ratingSummary: { average, count }, recomputed from the `ratings` table (subjectType
  // MERCHANT) every time a Customer rates via the invoice portal (AC-MER: Merchant rating).
  ratingSummary: jsonb('rating_summary'),
  // Running amount Cak Ed owes this Merchant (net of the Rp admin fee), settled weekly — see merchant_settlements
  // below. Owner decision, 27 Sep 2026: unlike Driver's saldo, this may go negative down to -50000 (an Admin
  // Keuangan correction/clawback), never further.
  balanceAmount: integer('balance_amount').notNull().default(0),
  ...timestamps(),
}, (t) => [
  uniqueIndex('merchants_slug_unique').on(t.slug).where(sql`${t.deletedAt} is null`),
  index('merchants_area_status_index').on(t.areaId, t.status),
  index('merchants_name_trgm_index').using('gin', t.name.op('gin_trgm_ops')),
  check('merchants_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('merchants_verification_valid', sql`${t.verificationStatus} in ('PENDING', 'VERIFIED', 'REJECTED')`),
  check('merchants_type_valid', sql`${t.merchantType} in ('FOOD', 'SHOP')`),
  check('merchants_balance_floor_valid', sql`${t.balanceAmount} >= -50000`),
]);

export const merchantBranches = pgTable('merchant_branches', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchantId: uuid('merchant_id').notNull().references(() => merchants.id),
  name: text('name').notNull(),
  address: text('address').notNull(),
  latitude: numeric('latitude', { precision: 9, scale: 6 }),
  longitude: numeric('longitude', { precision: 9, scale: 6 }),
  operatingStatus: text('operating_status').notNull().default('OPEN'),
  verificationStatus: text('verification_status').notNull().default('VERIFIED'),
  /** Ongkir origin for Marketplace orders (Owner decision, 27 Sep 2026): an Admin assigns these from Master Ongkir
   * when reviewing the branch, mirroring outlets.regionName — never Merchant self-declared, so a Merchant can never
   * pick a cheaper region to undercut their own customers' delivery fee. Null until an Admin sets it. */
  regionName: text('region_name'),
  tariffType: text('tariff_type'),
  /** Weekly schedule kept simple on purpose: one daily window (HH:MM), same every day. A holiday or unplanned
   * closure still uses operatingStatus=CLOSED above — the two are independent, matching README §3.3's distinction
   * between "Operating Hours" and "temporary close". Null on either means no schedule is enforced (always open). */
  opensAt: text('opens_at'),
  closesAt: text('closes_at'),
  /** Hari libur rutin (Cak Ed, 12 Des 2026): 0=Minggu..6=Sabtu, WIB. Pada hari itu cabang tampil Tutup dan tidak bisa dipesan; kosong = buka tiap hari. */
  closedDays: integer('closed_days').array().notNull().default(sql`'{}'::integer[]`),
  ...timestamps(),
}, (t) => [
  index('merchant_branches_merchant_index').on(t.merchantId),
  index('merchant_branches_name_trgm_index').using('gin', t.name.op('gin_trgm_ops')),
  index('merchant_branches_address_trgm_index').using('gin', t.address.op('gin_trgm_ops')),
  check('merchant_branches_closed_days_valid', sql`${t.closedDays} <@ array[0,1,2,3,4,5,6]`),
  check('merchant_branches_operating_valid', sql`${t.operatingStatus} in ('OPEN', 'CLOSED')`),
  check('merchant_branches_verification_valid', sql`${t.verificationStatus} in ('PENDING', 'VERIFIED', 'REJECTED')`),
  check('merchant_branches_tariff_valid', sql`${t.tariffType} is null or ${t.tariffType} in ('LAMKOT', 'NO_LAMKOT')`),
  check('merchant_branches_hours_valid', sql`(${t.opensAt} is null or ${t.opensAt} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') and (${t.closesAt} is null or ${t.closesAt} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')`),
]);

/** Per-day-of-week override of merchant_branches.opensAt/closesAt (Owner decision, 27 Sep 2026). Opt-in: a branch
 * with no rows here keeps using its single daily opensAt/closesAt exactly as before (isWithinHours falls back to
 * that when no matching day row exists) — existing branches never need backfilling. dayOfWeek: 0=Sunday..6=Saturday. */
export const merchantBranchHours = pgTable('merchant_branch_hours', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchantBranchId: uuid('merchant_branch_id').notNull().references(() => merchantBranches.id),
  dayOfWeek: integer('day_of_week').notNull(),
  opensAt: text('opens_at').notNull(),
  closesAt: text('closes_at').notNull(),
}, (t) => [
  uniqueIndex('merchant_branch_hours_branch_day_unique').on(t.merchantBranchId, t.dayOfWeek),
  check('merchant_branch_hours_day_valid', sql`${t.dayOfWeek} between 0 and 6`),
  check('merchant_branch_hours_format_valid', sql`${t.opensAt} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.closesAt} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
]);

/** No self-service invite flow yet (Phase 1 is single-owner) — this exists so adding one later needs no migration. */
export const merchantStaff = pgTable('merchant_staff', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchantId: uuid('merchant_id').notNull().references(() => merchants.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  staffRole: text('staff_role').notNull().default('STAFF'),
  status: text('status').notNull().default('ACTIVE'),
  invitedBy: uuid('invited_by').references(() => users.id),
  ...timestamps(),
}, (t) => [
  uniqueIndex('merchant_staff_merchant_user_unique').on(t.merchantId, t.userId).where(sql`${t.deletedAt} is null`),
  check('merchant_staff_role_valid', sql`${t.staffRole} in ('OWNER', 'STAFF')`),
  check('merchant_staff_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
]);

/** A Merchant's own marketplace catalog, scoped by branch — separate from the flat `products` table the Driver
 * self-input form uses (that one has no owner and no link to an outlet at all). Availability is modeled per
 * branch simply by which branch a row belongs to; a shared product across branches is a later reconciliation. */
export const merchantProducts = pgTable('merchant_products', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchantBranchId: uuid('merchant_branch_id').notNull().references(() => merchantBranches.id),
  name: text('name').notNull(),
  nameNormalized: text('name_normalized').notNull(),
  category: text('category'),
  price: integer('price').notNull(),
  description: text('description'),
  photoAssetId: uuid('photo_asset_id').references(() => fileAssets.id),
  /** Ukuran dan berat barang (Shop saja), diisi Merchant supaya Driver tidak perlu Validasi Barang. Berat dalam gram. */
  lengthCm: integer('length_cm'),
  widthCm: integer('width_cm'),
  heightCm: integer('height_cm'),
  weightGram: integer('weight_gram'),
  status: text('status').notNull().default('ACTIVE'),
  sortOrder: integer('sort_order').notNull().default(0),
  ...timestamps(),
}, (t) => [
  uniqueIndex('merchant_products_branch_name_unique').on(t.merchantBranchId, t.nameNormalized).where(sql`${t.deletedAt} is null`),
  index('merchant_products_branch_status_index').on(t.merchantBranchId, t.status),
  check('merchant_products_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('merchant_products_price_valid', sql`${t.price} >= 0`),
]);

/** A product's option groups (e.g. "Ukuran", "Topping") — AC-MER-002. `selectionType` SINGLE means the Customer
 * picks exactly one choice from the group (radio-like, e.g. size); MULTIPLE means zero-or-more (checkbox-like,
 * e.g. toppings). `required` only applies to SINGLE groups — a required MULTIPLE group would just mean "pick at
 * least one", which real menus rarely need, so it is left unenforced rather than adding a rule nobody asked for. */
export const merchantProductOptionGroups = pgTable('merchant_product_option_groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchantProductId: uuid('merchant_product_id').notNull().references(() => merchantProducts.id),
  name: text('name').notNull(),
  selectionType: text('selection_type').notNull(),
  required: boolean('required').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  ...timestamps(),
}, (t) => [
  index('merchant_product_option_groups_product_index').on(t.merchantProductId),
  check('merchant_product_option_groups_selection_type_valid', sql`${t.selectionType} in ('SINGLE', 'MULTIPLE')`),
]);

export const merchantProductOptionChoices = pgTable('merchant_product_option_choices', {
  id: uuid('id').primaryKey().defaultRandom(),
  optionGroupId: uuid('option_group_id').notNull().references(() => merchantProductOptionGroups.id),
  name: text('name').notNull(),
  priceDelta: integer('price_delta').notNull().default(0),
  status: text('status').notNull().default('ACTIVE'),
  sortOrder: integer('sort_order').notNull().default(0),
  ...timestamps(),
}, (t) => [
  index('merchant_product_option_choices_group_index').on(t.optionGroupId),
  check('merchant_product_option_choices_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('merchant_product_option_choices_delta_valid', sql`${t.priceDelta} >= 0`),
]);

/** Variasi produk (Owner decision, 5 Okt 2026): up to 3 groups per product (e.g. VARIAN, LEVEL, SERIES), each with options. */
export const merchantProductVariantGroups = pgTable('merchant_product_variant_groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchantProductId: uuid('merchant_product_id').notNull().references(() => merchantProducts.id),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  ...timestamps(),
}, (t) => [index('merchant_product_variant_groups_product_index').on(t.merchantProductId)]);

export const merchantProductVariantOptions = pgTable('merchant_product_variant_options', {
  id: uuid('id').primaryKey().defaultRandom(),
  groupId: uuid('group_id').notNull().references(() => merchantProductVariantGroups.id),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  ...timestamps(),
}, (t) => [index('merchant_product_variant_options_group_index').on(t.groupId)]);

/** One sellable combination of a product's variant options. Every combination of the groups has a row: a combination that
 * is not sold is INACTIVE (nonaktif or habis), never missing. `combo_key` is the sorted option ids joined by '|'. */
export const merchantProductSkus = pgTable('merchant_product_skus', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchantProductId: uuid('merchant_product_id').notNull().references(() => merchantProducts.id),
  comboKey: text('combo_key').notNull(),
  label: text('label').notNull(),
  price: integer('price').notNull(),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [
  uniqueIndex('merchant_product_skus_combo_unique').on(t.merchantProductId, t.comboKey),
  check('merchant_product_skus_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('merchant_product_skus_price_valid', sql`${t.price} >= 0`),
]);

/** Up to nine photos per product (Owner, 5 Okt 2026). The first one is the product's main photo. */
export const merchantProductPhotos = pgTable('merchant_product_photos', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchantProductId: uuid('merchant_product_id').notNull().references(() => merchantProducts.id),
  photoAssetId: uuid('photo_asset_id').notNull().references(() => fileAssets.id),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [index('merchant_product_photos_product_index').on(t.merchantProductId, t.sortOrder)]);

/** A Merchant's own promo (Owner decision, 27 Sep 2026: percent-or-fixed discount, no Admin approval — Merchant is
 * already trusted to self-manage products/branches at this stage). Automatic at checkout when a matching order
 * qualifies, never a code the Customer types in. Always product-or-branch scoped to one branch: a Marketplace order
 * only ever comes from one branch, so there is no case for a promo spanning several. `productIds` null means the
 * promo applies to the whole branch; a non-empty array narrows it to specific products, matching AC-MER-006. */
export const merchantPromos = pgTable('merchant_promos', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchantBranchId: uuid('merchant_branch_id').notNull().references(() => merchantBranches.id),
  name: text('name').notNull(),
  discountType: text('discount_type').notNull(),
  discountPercent: integer('discount_percent'),
  discountAmount: integer('discount_amount'),
  maxDiscountAmount: integer('max_discount_amount'),
  minSubtotalAmount: integer('min_subtotal_amount').notNull().default(0),
  productIds: jsonb('product_ids'),
  startsAt: time('starts_at'),
  endsAt: time('ends_at'),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [
  index('merchant_promos_branch_status_index').on(t.merchantBranchId, t.status),
  check('merchant_promos_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  // FREE_ONGKIR (Owner decision, 27 Sep 2026): discountAmount is reused as the ongkir-discount nominal (never the
  // product subtotal) — waived from the delivery fee at checkout, capped at min 1000 so a promo can't be set to a
  // near-zero, meaningless amount.
  check('merchant_promos_discount_type_valid', sql`${t.discountType} in ('PERCENT', 'FIXED', 'FREE_ONGKIR')`),
  check('merchant_promos_discount_shape_valid', sql`(${t.discountType} = 'PERCENT' and ${t.discountPercent} between 1 and 100 and ${t.discountAmount} is null) or (${t.discountType} = 'FIXED' and ${t.discountAmount} > 0 and ${t.discountPercent} is null) or (${t.discountType} = 'FREE_ONGKIR' and ${t.discountAmount} >= 1000 and ${t.discountPercent} is null)`),
  check('merchant_promos_max_discount_valid', sql`${t.maxDiscountAmount} is null or ${t.maxDiscountAmount} > 0`),
  check('merchant_promos_min_subtotal_valid', sql`${t.minSubtotalAmount} >= 0`),
  check('merchant_promos_period_valid', sql`${t.startsAt} is null or ${t.endsAt} is null or ${t.startsAt} < ${t.endsAt}`),
]);

// ---- Marketplace banner ads (Owner decision, 27 Sep 2026): Admin/Ops define paid placement options; a Merchant
// picks one, pays outside the system, uploads proof, then confirms via a wa.me link — Admin verifies manually
// before the banner goes live. Never versioned like commissionRules: multiple placement options coexist at once
// (a catalog, not a single active rate), so price/duration are snapshotted onto each submission instead.
export const merchantBannerPlacements = pgTable('merchant_banner_placements', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  description: text('description'),
  price: integer('price').notNull(),
  durationDays: integer('duration_days').notNull(),
  status: text('status').notNull().default('ACTIVE'),
  createdBy: uuid('created_by').references(() => users.id),
  ...timestamps(),
}, (t) => [
  check('merchant_banner_placements_price_valid', sql`${t.price} >= 0`),
  check('merchant_banner_placements_duration_valid', sql`${t.durationDays} >= 1`),
  check('merchant_banner_placements_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
]);

export const merchantBannerSubmissions = pgTable('merchant_banner_submissions', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchantId: uuid('merchant_id').notNull().references(() => merchants.id),
  placementId: uuid('placement_id').notNull().references(() => merchantBannerPlacements.id),
  bannerImageAssetId: uuid('banner_image_asset_id').notNull().references(() => fileAssets.id),
  paymentProofAssetId: uuid('payment_proof_asset_id').notNull().references(() => fileAssets.id),
  // Snapshotted from the placement at submission time, same reasoning as commissionPercent/merchantFeeAmount on
  // orders — a later price/duration change on the placement must never rewrite what this Merchant already agreed to.
  priceAmount: integer('price_amount').notNull(),
  durationDays: integer('duration_days').notNull(),
  status: text('status').notNull().default('SUBMITTED'),
  rejectionReason: text('rejection_reason'),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: time('reviewed_at'),
  startsAt: time('starts_at'),
  endsAt: time('ends_at'),
  ...timestamps(),
}, (t) => [
  index('merchant_banner_submissions_merchant_index').on(t.merchantId, t.status),
  index('merchant_banner_submissions_active_window_index').on(t.status, t.startsAt, t.endsAt),
  check('merchant_banner_submissions_status_valid', sql`${t.status} in ('SUBMITTED', 'APPROVED', 'REJECTED')`),
  check('merchant_banner_submissions_price_valid', sql`${t.priceAmount} >= 0`),
  check('merchant_banner_submissions_duration_valid', sql`${t.durationDays} >= 1`),
]);

// ---- Merchant settlement (Owner decision, 27 Sep 2026) -----------------------------------------------------
// Merchant is billed weekly, not daily like Driver (README/AGENTS.md finance model): an automatic job posts one
// AUTO row per Merchant per ISO week (Mon-Sun WIB) summarizing that week's COMPLETED Marketplace orders, adding
// the net amount to merchants.balanceAmount. Admin Keuangan can also post a MANUAL_ADJUSTMENT row (e.g. marking a
// balance paid out, or a correction) — both kinds share this one table so the running balance has one audit trail.
export const merchantSettlements = pgTable('merchant_settlements', {
  id: uuid('id').primaryKey().defaultRandom(),
  merchantId: uuid('merchant_id').notNull().references(() => merchants.id),
  kind: text('kind').notNull().default('AUTO'),
  periodStart: time('period_start'),
  periodEnd: time('period_end'),
  orderCount: integer('order_count').notNull().default(0),
  grossSales: integer('gross_sales').notNull().default(0),
  adminFeeTotal: integer('admin_fee_total').notNull().default(0),
  netAmount: integer('net_amount').notNull(),
  balanceBefore: integer('balance_before').notNull(),
  balanceAfter: integer('balance_after').notNull(),
  note: text('note'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('merchant_settlements_merchant_period_unique').on(t.merchantId, t.periodStart).where(sql`${t.kind} = 'AUTO'`),
  index('merchant_settlements_merchant_index').on(t.merchantId, t.createdAt),
  check('merchant_settlements_kind_valid', sql`${t.kind} in ('AUTO', 'MANUAL_ADJUSTMENT')`),
]);

// ---- Public Merchant registration (Owner decision, 28 Sep 2026) --------------------------------
/** A Merchant applicant is a new login identity: WhatsApp and email may not belong to any existing account, and the outlet name must be unused. Admin approval creates the user, the MERCHANT role and the merchant profile. */
export const merchantApplications = pgTable('merchant_applications', {
  id: uuid('id').primaryKey().defaultRandom(),
  status: text('status').notNull().default('PENDING'),
  ownerName: text('owner_name').notNull(),
  whatsappNumber: text('whatsapp_number').notNull(),
  email: text('email').notNull(),
  outletName: text('outlet_name').notNull(),
  outletNameNormalized: text('outlet_name_normalized').notNull(),
  merchantType: text('merchant_type').notNull(),
  addressText: text('address_text').notNull(),
  regionName: text('region_name').notNull(),
  categoryId: uuid('category_id').references(() => merchantCategories.id),
  logoAssetId: uuid('logo_asset_id').references(() => fileAssets.id),
  frontPhotoAssetId: uuid('front_photo_asset_id').references(() => fileAssets.id),
  latitude: numeric('latitude', { precision: 9, scale: 6 }),
  longitude: numeric('longitude', { precision: 9, scale: 6 }),
  contactReference: text('contact_reference'),
  consentAcceptedAt: time('consent_accepted_at').notNull(),
  submittedAt: time('submitted_at').notNull().defaultNow(),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: time('reviewed_at'),
  reviewNote: text('review_note'),
  merchantId: uuid('merchant_id').references(() => merchants.id),
  /** The collected outlet the applicant says is theirs; an Admin confirms it on approval (Owner, 21 Okt 2026). */
  claimOutletId: uuid('claim_outlet_id').references(() => outlets.id),
  /** Pledge not to mark up menu/shelf prices unless the outlet charges PPN (Cak Ed, 1 Des 2026); VAT is switched on per merchant and needs proof. */
  noMarkupAcceptedAt: time('no_markup_accepted_at'),
  vatRegistered: boolean('vat_registered').notNull().default(false),
  vatProofAssetId: uuid('vat_proof_asset_id').references(() => fileAssets.id),
  registrationAreaCode: text('registration_area_code'),
}, (t) => [
  uniqueIndex('merchant_applications_pending_claim').on(t.claimOutletId).where(sql`${t.status} = 'PENDING' and ${t.claimOutletId} is not null`),
  index('merchant_applications_status_index').on(t.status, t.submittedAt),
  uniqueIndex('merchant_applications_pending_phone').on(t.whatsappNumber).where(sql`${t.status} = 'PENDING'`),
  uniqueIndex('merchant_applications_pending_email').on(sql`lower(${t.email})`).where(sql`${t.status} = 'PENDING'`),
  uniqueIndex('merchant_applications_pending_outlet').on(t.outletNameNormalized).where(sql`${t.status} = 'PENDING'`),
  check('merchant_applications_status_valid', sql`${t.status} in ('PENDING', 'APPROVED', 'REJECTED')`),
  check('merchant_applications_type_valid', sql`${t.merchantType} in ('FOOD', 'SHOP')`),
]);

// ---- Password sign-in, the fallback when Google is unavailable (Owner decision, 28 Sep 2026) ---
/** One scrypt-hashed password per account; the username is the account's registered email. Failed attempts lock the account for a while. */
export const userPasswords = pgTable('user_passwords', {
  userId: uuid('user_id').primaryKey().references(() => users.id),
  passwordHash: text('password_hash').notNull(),
  /** True while the account still uses the shared starting password given at approval; the driver app blocks everything until it is changed (Owner, 8 Nov 2026). */
  mustChange: boolean('must_change').notNull().default(false),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: time('locked_until'),
  updatedAt: time('updated_at').notNull().defaultNow(),
  createdAt: time('created_at').notNull().defaultNow(),
});

// ---- PIN verifikasi tambahan 6 digit (Owner, 2 Nov 2026): pengganti login ulang Google untuk aksi sensitif ----------
/** One scrypt-hashed 6-digit PIN per account; five wrong attempts lock it for a while. Replaces Google re-login as the everyday step-up. */
export const userStepUpPins = pgTable('user_step_up_pins', {
  userId: uuid('user_id').primaryKey().references(() => users.id),
  pinHash: text('pin_hash').notNull(),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: time('locked_until'),
  updatedAt: time('updated_at').notNull().defaultNow(),
  createdAt: time('created_at').notNull().defaultNow(),
});

// ---- Customer support from the invoice page (AC-CUS-012; Owner, 25 Okt 2026) ---------------------------------
export const SUPPORT_CATEGORIES = ['KETERLAMBATAN', 'BARANG', 'DRIVER', 'PEMBAYARAN', 'LAINNYA'] as const;
export const SUPPORT_STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED'] as const;
/** One request per problem, always tied to an order (the invoice link is the customer's proof) and to the driver who held it, so complaints can be counted per driver. */
export const supportRequests = pgTable('support_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestCode: text('request_code').notNull().unique(),
  orderId: uuid('order_id').notNull().references(() => orders.id),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  driverId: uuid('driver_id').references(() => drivers.id),
  category: text('category').notNull(),
  status: text('status').notNull().default('OPEN'),
  assignedTo: uuid('assigned_to').references(() => users.id),
  resolutionNote: text('resolution_note'),
  resolvedAt: time('resolved_at'),
  resolvedBy: uuid('resolved_by').references(() => users.id),
  /** Set by the customer's latest message and cleared by the next admin reply: "waiting for us". */
  awaitingAdminSince: time('awaiting_admin_since'),
  /** Who the complaint is about, chosen by the customer (Cak Ed, 16 Nov 2026, poin 18): DRIVER, ADMIN or COMPANY (Cak Ed Delivery). Only DRIVER complaints affect the driver's quality score. Null = not chosen. */
  complaintTarget: text('complaint_target'),
  /** The admin's verdict when closing a DRIVER complaint: false = not proven, so it no longer counts against the driver. Null = undecided (still counts while open). */
  driverFault: boolean('driver_fault'),
  ...timestamps(),
}, (t) => [
  check('support_requests_target_valid', sql`${t.complaintTarget} is null or ${t.complaintTarget} in ('DRIVER', 'ADMIN', 'COMPANY')`),
  index('support_requests_status_created_index').on(t.status, t.createdAt),
  index('support_requests_order_index').on(t.orderId),
  index('support_requests_driver_index').on(t.driverId, t.createdAt),
  index('support_requests_customer_index').on(t.customerId, t.createdAt),
  check('support_requests_category_valid', sql`${t.category} in ('KETERLAMBATAN', 'BARANG', 'DRIVER', 'PEMBAYARAN', 'LAINNYA')`),
  check('support_requests_status_valid', sql`${t.status} in ('OPEN', 'IN_PROGRESS', 'RESOLVED')`),
]);
export const supportMessages = pgTable('support_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestId: uuid('request_id').notNull().references(() => supportRequests.id),
  senderType: text('sender_type').notNull(),
  senderUserId: uuid('sender_user_id').references(() => users.id),
  body: text('body').notNull(),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [
  index('support_messages_request_index').on(t.requestId, t.createdAt),
  check('support_messages_sender_valid', sql`${t.senderType} in ('CUSTOMER', 'ADMIN')`),
]);
export const supportStatusEvents = pgTable('support_status_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestId: uuid('request_id').notNull().references(() => supportRequests.id),
  fromStatus: text('from_status'),
  toStatus: text('to_status').notNull(),
  actorType: text('actor_type').notNull(),
  actorUserId: uuid('actor_user_id').references(() => users.id),
  note: text('note'),
  occurredAt: time('occurred_at').notNull().defaultNow(),
}, (t) => [index('support_status_events_request_index').on(t.requestId, t.occurredAt)]);

/** Isian order mitra di luar perjanjian (Send tambahan, Cak Ed 23 dan 27 Des 2026). */
export type PartnerSendDetails = {
  /** Cak Ed, 27 Des 2026: one end of the order is always the mitra, so only the other address, its region and the goods are kept. */
  address: string; region: string; item_description: string;
};

// Mitra Rumah Sakit dan laboratorium (Cak Ed, 15 Nov 2026): RSINU, RSIM, Prodia. Their orders live apart from the regular `orders`
// so they never touch the driver saldo, target, reward, Gacor or ON BID. Money is settled per periode (tahap 2), not per order.
export const partners = pgTable('partners', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  /** PER_TUJUAN = ongkir per tujuan (RSINU, RSIM); KUNJUNGAN = kunjungan harian dengan tagihan flat (Prodia). */
  kind: text('kind').notNull().default('PER_TUJUAN'),
  invoicePrefix: text('invoice_prefix').notNull(),
  /** Persentase Setoran khusus driver mitra ini (Cak Ed, 23 Des 2026; Prodia). Null = ikut persentase tiap tujuan. */
  commissionPercent: numeric('commission_percent', { precision: 5, scale: 2 }),
  /** Hak khusus driver order Mitra (Cak Ed, 29 Des 2026). Null = tanpa reward minimal. */
  rewardPercent: numeric('reward_percent', { precision: 5, scale: 2 }),
  rewardMinOrders: integer('reward_min_orders').notNull().default(1),
  penaltyFree: boolean('penalty_free').notNull().default(false),
  nextSeq: integer('next_seq').notNull().default(1),
  allowParking: boolean('allow_parking').notNull().default(true),
  allowWaiting: boolean('allow_waiting').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [
  uniqueIndex('partners_code_active_unique').on(t.code).where(sql`${t.deletedAt} is null`),
  check('partners_kind_valid', sql`${t.kind} in ('PER_TUJUAN', 'KUNJUNGAN')`),
  check('partners_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('partners_reward_valid', sql`(${t.rewardPercent} is null or (${t.rewardPercent} > 0 and ${t.rewardPercent} <= 100)) and ${t.rewardMinOrders} >= 1`),
  check('partners_commission_valid', sql`${t.commissionPercent} is null or (${t.commissionPercent} >= 0 and ${t.commissionPercent} <= 100)`),
]);
export const partnerServices = pgTable('partner_services', {
  id: uuid('id').primaryKey().defaultRandom(),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  name: text('name').notNull(),
  /** Ongkir pasien: what is claimed from the partner. Ongkir driver: what the driver is paid. Both in rupiah. */
  patientFee: integer('patient_fee').notNull().default(0),
  driverFee: integer('driver_fee').notNull().default(0),
  outOfHoursCharge: integer('out_of_hours_charge').notNull().default(0),
  /** The places reported one by one, in order; null = derived from the name ("A - B - C" = three places, otherwise Ambil + Tiba). */
  stops: jsonb('stops').$type<string[] | null>(),
  /** ARRIVAL = each place is reported with time, GPS and photo; ADA_KOSONG = each place is reported as Ada (samples) or Kosong. */
  stopMode: text('stop_mode').notNull().default('ARRIVAL'),
  /** LAMKOT caps the charge tunggu at Rp20.000; NO_LAMKOT follows the waiting time. Null until the owner fills it in (treated as LAMKOT). */
  tariffType: text('tariff_type'),
  commissionPercent: numeric('commission_percent', { precision: 5, scale: 2 }).notNull().default('10'),
  /** The first N completed orders of a driver in a month carry no commission (Prodia Surabaya: 2). */
  commissionFreeMonthly: integer('commission_free_monthly').notNull().default(0),
  /** KUNJUNGAN services count one visit per working day; a driver can open it once a day. */
  oncePerDay: boolean('once_per_day').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  status: text('status').notNull().default('ACTIVE'),
  ...timestamps(),
}, (t) => [
  index('partner_services_partner_index').on(t.partnerId, t.sortOrder),
  check('partner_services_stop_mode_valid', sql`${t.stopMode} in ('ARRIVAL', 'ADA_KOSONG')`),
  check('partner_services_tariff_valid', sql`${t.tariffType} is null or ${t.tariffType} in ('LAMKOT', 'NO_LAMKOT')`),
  check('partner_services_status_valid', sql`${t.status} in ('ACTIVE', 'INACTIVE')`),
  check('partner_services_fees_valid', sql`${t.patientFee} >= 0 and ${t.driverFee} >= 0 and ${t.outOfHoursCharge} >= 0`),
]);
/** The drivers allowed to input orders for a partner. */
export const partnerDrivers = pgTable('partner_drivers', {
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  isCoordinator: boolean('is_coordinator').notNull().default(false),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.partnerId, t.driverId] })]);
export const partnerOrders = pgTable('partner_orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  /** Null = Send tambahan di luar perjanjian; isinya ada di send_details. */
  serviceId: uuid('service_id').references(() => partnerServices.id),
  sendDetails: jsonb('send_details').$type<PartnerSendDetails | null>(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  invoiceCode: text('invoice_code').notNull().unique(),
  serviceName: text('service_name').notNull(),
  stopMode: text('stop_mode').notNull(),
  /** Price snapshot: a later change of the master never touches an order already made. */
  patientFee: integer('patient_fee').notNull(),
  driverFee: integer('driver_fee').notNull(),
  outOfHoursCharge: integer('out_of_hours_charge').notNull().default(0),
  waitingCharge: integer('waiting_charge').notNull().default(0),
  waitingStartedAt: time('waiting_started_at'),
  waitingEndedAt: time('waiting_ended_at'),
  parkingAmount: integer('parking_amount').notNull().default(0),
  commissionPercent: numeric('commission_percent', { precision: 5, scale: 2 }).notNull().default('0'),
  commissionAmount: integer('commission_amount').notNull().default(0),
  status: text('status').notNull().default('ON_PROGRESS'),
  /** Jakarta calendar day (yyyy-mm-dd) the order started, for the periods and the once-a-day rule. */
  businessDate: text('business_date').notNull(),
  startedAt: time('started_at').notNull().defaultNow(),
  completedAt: time('completed_at'),
  cancelledAt: time('cancelled_at'),
  cancelNote: text('cancel_note'),
  ...timestamps(),
}, (t) => [
  index('partner_orders_partner_date_index').on(t.partnerId, t.businessDate),
  index('partner_orders_driver_status_index').on(t.driverId, t.status),
  check('partner_orders_status_valid', sql`${t.status} in ('ON_PROGRESS', 'COMPLETED', 'CANCELLED')`),
  check('partner_orders_tujuan_or_send', sql`${t.serviceId} is not null or ${t.sendDetails} is not null`),
]);
export const partnerOrderStops = pgTable('partner_order_stops', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => partnerOrders.id),
  seq: integer('seq').notNull(),
  label: text('label').notNull(),
  /** Set when reported. ADA or KOSONG for ADA_KOSONG services. */
  result: text('result'),
  reportedAt: time('reported_at'),
  latitude: numeric('latitude', { precision: 9, scale: 6 }),
  longitude: numeric('longitude', { precision: 9, scale: 6 }),
  accuracyM: integer('accuracy_m'),
  photoAssetId: uuid('photo_asset_id').references(() => fileAssets.id),
  note: text('note'),
}, (t) => [uniqueIndex('partner_order_stops_seq_unique').on(t.orderId, t.seq), check('partner_order_stops_result_valid', sql`${t.result} is null or ${t.result} in ('ADA', 'KOSONG')`)]);

/**
 * Peta Region (Cak Ed, 22 Nov 2026, poin 26): the boundary of one Master Ongkir region (Desa, Kecamatan, Kabupaten), imported from open data and
 * matched by name, or drawn by the Owner. A GPS point is turned into a region by finding the ACTIVE boundary that contains it.
 * PENDING = a plausible match the Owner still confirms; REJECTED = the Owner said no (kept so the next import does not propose it again).
 */
export const regionBoundaries = pgTable('region_boundaries', {
  id: uuid('id').primaryKey().defaultRandom(),
  areaId: uuid('area_id').notNull().references(() => areas.id),
  regionKey: text('region_key').notNull(),
  regionName: text('region_name').notNull(),
  geometry: jsonb('geometry').$type<RegionGeometry>().notNull(),
  minLng: doublePrecision('min_lng').notNull(),
  minLat: doublePrecision('min_lat').notNull(),
  maxLng: doublePrecision('max_lng').notNull(),
  maxLat: doublePrecision('max_lat').notNull(),
  status: text('status').notNull().default('PENDING'),
  source: text('source').notNull(),
  matchType: text('match_type').notNull(),
  confidence: integer('confidence').notNull().default(0),
  sourceName: text('source_name'),
  sourceRef: text('source_ref'),
  note: text('note'),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: time('reviewed_at'),
  ...timestamps(),
}, (t) => [
  uniqueIndex('region_boundaries_region_unique').on(t.areaId, t.regionKey).where(sql`${t.deletedAt} is null`),
  index('region_boundaries_lookup_index').on(t.status, t.minLng, t.maxLng),
  check('region_boundaries_status_valid', sql`${t.status} in ('ACTIVE', 'PENDING', 'REJECTED')`),
  check('region_boundaries_source_valid', sql`${t.source} in ('OSM', 'UPLOAD', 'MANUAL')`),
  check('region_boundaries_match_valid', sql`${t.matchType} in ('EXACT', 'AUTO_FUZZY', 'PENDING', 'MANUAL')`),
]);

/** Saran alamat usage per key hash, month (YYYY-MM) and SKU (AUTOCOMPLETE, DETAILS, PHOTON). Never holds a key itself. */
export const placesUsage = pgTable('places_usage', {
  keyHash: text('key_hash').notNull(), period: text('period').notNull(), sku: text('sku').notNull(), count: integer('count').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.keyHash, t.period, t.sku], name: 'places_usage_pk' })]);

/** One permanent registration link for all staff (Owner, 14 Des 2026; one link, the applicant picks the Jabatan). The token only changes when the Owner resets it. */
export const staffInviteLinks = pgTable('staff_invite_links', {
  roleCode: text('role_code').primaryKey(), token: text('token').notNull().unique(), createdAt: time('created_at').notNull().defaultNow(), rotatedAt: time('rotated_at'),
}, (t) => [check('staff_invite_links_role_valid', sql`${t.roleCode} = 'STAFF'`)]);

/** A staff registrant waiting for HRD or the Owner. No password is chosen at sign-up; a random starting one is set on approval. */
export const staffApplications = pgTable('staff_applications', {
  id: uuid('id').primaryKey().defaultRandom(), roleCode: text('role_code').notNull(), status: text('status').notNull().default('PENDING'),
  displayName: text('display_name').notNull(), nickname: text('nickname'), whatsappNumber: text('whatsapp_number').notNull(), email: text('email').notNull(), passwordHash: text('password_hash'),
  submittedAt: time('submitted_at').notNull().defaultNow(), reviewedBy: uuid('reviewed_by').references(() => users.id), reviewedAt: time('reviewed_at'), reviewNote: text('review_note'), userId: uuid('user_id').references(() => users.id),
  addressText: text('address_text'), birthPlace: text('birth_place'), birthDate: text('birth_date'), nik: text('nik'), simAssetId: uuid('sim_asset_id').references(() => fileAssets.id), simExpiresOn: text('sim_expires_on'),
}, (t) => [
  check('staff_applications_role_valid', sql`${t.roleCode} in ('OPS_ADMIN', 'HRD', 'FINANCE_ADMIN')`), check('staff_applications_status_valid', sql`${t.status} in ('PENDING', 'APPROVED', 'REJECTED')`),
  uniqueIndex('staff_applications_pending_phone').on(t.whatsappNumber).where(sql`${t.status} = 'PENDING'`), uniqueIndex('staff_applications_pending_email').on(sql`lower(${t.email})`).where(sql`${t.status} = 'PENDING'`),
  index('staff_applications_status_idx').on(t.status, t.submittedAt),
]);

// ---- Kasbon karyawan dan driver (Cak Ed, 23 Des 2026) ----------------------------------------------------

/** Advance on salary for Admin OPS and HRD: at most half of the base salary earned so far in `periodMonth`, taken back from that month's slip (payday the 2nd). */
export const staffKasbons = pgTable('staff_kasbons', {
  id: uuid('id').primaryKey().defaultRandom(),
  kasbonNumber: text('kasbon_number').notNull().unique(),
  userId: uuid('user_id').notNull().references(() => users.id),
  periodMonth: text('period_month').notNull(),
  amount: integer('amount').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('REQUESTED'),
  repaidAmount: integer('repaid_amount').notNull().default(0),
  dueDate: text('due_date').notNull(),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: time('reviewed_at'),
  reviewNote: text('review_note'),
  proofAssetId: uuid('proof_asset_id').references(() => fileAssets.id),
  paidOffAt: time('paid_off_at'),
  ...timestamps(),
}, (t) => [
  index('staff_kasbons_user_index').on(t.userId, t.periodMonth),
  index('staff_kasbons_status_index').on(t.status),
  uniqueIndex('staff_kasbons_one_request').on(t.userId).where(sql`${t.status} = 'REQUESTED'`),
  check('staff_kasbons_status_valid', sql`${t.status} in ('REQUESTED', 'ACTIVE', 'PAID', 'REJECTED', 'CANCELLED')`),
  check('staff_kasbons_amount_valid', sql`${t.amount} > 0 and ${t.repaidAmount} >= 0 and ${t.repaidAmount} <= ${t.amount}`),
]);

export const staffKasbonRepayments = pgTable('staff_kasbon_repayments', {
  id: uuid('id').primaryKey().defaultRandom(),
  kasbonId: uuid('kasbon_id').notNull().references(() => staffKasbons.id),
  payrollSlipId: uuid('payroll_slip_id').notNull().references(() => payrollSlips.id),
  amount: integer('amount').notNull(),
  voidedAt: time('voided_at'),
  createdAt: time('created_at').notNull().defaultNow(),
}, (t) => [index('staff_kasbon_repayments_slip_index').on(t.payrollSlipId), check('staff_kasbon_repayments_amount_valid', sql`${t.amount} > 0`)]);

/** Driver kasbon: requested by the driver, verified by HRD, approved and paid out by Finance, repaid from the saldo per day or per week. */
export const driverKasbons = pgTable('driver_kasbons', {
  id: uuid('id').primaryKey().defaultRandom(),
  kasbonNumber: text('kasbon_number').notNull().unique(),
  driverId: uuid('driver_id').notNull().references(() => drivers.id),
  requestedAmount: integer('requested_amount').notNull(),
  /** The amount Finance paid out; 0 until then. */
  amount: integer('amount').notNull().default(0),
  reason: text('reason').notNull(),
  method: text('method').notNull(),
  installmentAmount: integer('installment_amount').notNull().default(0),
  dueDate: text('due_date'),
  status: text('status').notNull().default('REQUESTED'),
  repaidAmount: integer('repaid_amount').notNull().default(0),
  verifiedBy: uuid('verified_by').references(() => users.id),
  verifiedAt: time('verified_at'),
  verifyNote: text('verify_note'),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: time('reviewed_at'),
  reviewNote: text('review_note'),
  proofAssetId: uuid('proof_asset_id').references(() => fileAssets.id),
  disbursedDate: text('disbursed_date'),
  paidOffDate: text('paid_off_date'),
  /** An installment was taken while the saldo could not cover it, or the kasbon ended after its due date: the next limit starts again at the first tier. */
  wasLate: boolean('was_late').notNull().default(false),
  ...timestamps(),
}, (t) => [
  index('driver_kasbons_driver_index').on(t.driverId, t.createdAt),
  index('driver_kasbons_status_index').on(t.status),
  uniqueIndex('driver_kasbons_one_open').on(t.driverId).where(sql`${t.status} in ('REQUESTED', 'VERIFIED', 'ACTIVE')`),
  check('driver_kasbons_status_valid', sql`${t.status} in ('REQUESTED', 'VERIFIED', 'ACTIVE', 'PAID', 'REJECTED', 'CANCELLED')`),
  check('driver_kasbons_method_valid', sql`${t.method} in ('DAILY', 'WEEKLY')`),
  check('driver_kasbons_amount_valid', sql`${t.requestedAmount} > 0 and ${t.amount} >= 0 and ${t.repaidAmount} >= 0 and ${t.repaidAmount} <= ${t.amount}`),
]);

/** The Owner's override of the eligibility rules for one driver. */
export const driverKasbonAccess = pgTable('driver_kasbon_access', {
  driverId: uuid('driver_id').primaryKey().references(() => drivers.id),
  mode: text('mode').notNull(),
  note: text('note'),
  setBy: uuid('set_by').references(() => users.id),
  updatedAt: time('updated_at').notNull().defaultNow(),
}, (t) => [check('driver_kasbon_access_mode_valid', sql`${t.mode} in ('ALLOW', 'BLOCK')`)]);

/** Laporan klaim Mitra RS yang sudah diterbitkan dengan TTD QR: isinya dikunci lewat digest (Cak Ed, 27 Des 2026). */
export const partnerClaimDocuments = pgTable('partner_claim_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  periodFrom: date('period_from').notNull(),
  periodTo: date('period_to').notNull(),
  invoiceNumber: text('invoice_number').notNull().default(''),
  digest: text('digest').notNull(),
  orderCount: integer('order_count').notNull(),
  totalAmount: integer('total_amount').notNull(),
  issuedByName: text('issued_by_name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex('partner_claim_documents_content_unique').on(table.partnerId, table.periodFrom, table.periodTo, table.digest)]);

export const partnerClaimSignatures = pgTable('partner_claim_signatures', {
  id: uuid('id').primaryKey().defaultRandom(),
  documentId: uuid('document_id').notNull().references(() => partnerClaimDocuments.id),
  role: text('role', { enum: ['FINANCE_ADMIN', 'OWNER'] }).notNull(),
  /** Random; the QR opens /verifikasi/klaim/<code>. */
  code: text('code').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id),
  signerName: text('signer_name').notNull(),
  signedAt: timestamp('signed_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex('partner_claim_signatures_role_unique').on(table.documentId, table.role), uniqueIndex('partner_claim_signatures_code_unique').on(table.code)]);
