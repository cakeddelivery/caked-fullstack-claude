import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { aiActionApprovals, aiActionRequests, auditLogs, devices, permissions, rbacIdempotency, rolePermissions, roles, sessions, userRoles, users } from '../src/db/schema.js';
import { PERMISSION_KEYS } from '../src/modules/rbac/registry.js';
import { hashToken } from '../src/shared/security.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl && !new URL(databaseUrl).pathname.endsWith('_auth_test')) throw new Error('Approval tests require a dedicated auth_test database');

describe.skipIf(!databaseUrl)('RBAC approval integration with real step-up API', () => {
  const resources = createDatabase(databaseUrl!);
  const config = { databaseUrl: databaseUrl!, nodeEnv: 'test' as const, host: '127.0.0.1', port: 3001, allowedOrigin: 'http://localhost:3001', tokenSecret: 'test-only-secret-longer-than-thirty-two-characters', otpTtlSeconds: 300, sessionTtlSeconds: 3600, email: { provider: 'resend' as const, resendApiKey: 'test-key', from: 'test@example.com' } };
  // Owner step-up sends its code by email — stands in for Resend, no real network call is ever made.
  const codes = new Map<string, string>();
  const emailFetcher: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith('https://api.resend.com/emails')) throw new Error('unexpected fetch in test: ' + url);
    const body = JSON.parse(String(init?.body)) as { to: string[]; text: string };
    const match = /Kode OTP Cak Ed Anda: (\d{6})/.exec(body.text);
    if (match) codes.set(body.to[0]!, match[1]!);
    return new Response('{}', { status: 200 });
  };
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ownerRoleId: string;
  let client = 0;
  type Actor = { id: string; sessionId: string; token: string; assignmentId: string; number: string };
  const auth = (actor: Actor, key = randomUUID()) => ({ authorization: `Bearer ${actor.token}`, 'idempotency-key': key });
  const request = (actor: Actor, method: 'POST' | 'PATCH', url: string, payload: unknown, key = randomUUID()) => app.inject({ method, url: `/api/v1${url}`, remoteAddress: `127.2.${Math.floor(++client / 250)}.${client % 250 + 1}`, headers: { ...auth(actor, key), 'content-type': 'application/json' }, payload: JSON.stringify(payload) });
  async function actor(): Promise<Actor> {
    const id = randomUUID(), sessionId = randomUUID(), deviceId = randomUUID(), assignmentId = randomUUID();
    const token = randomBytes(32).toString('base64url'), number = `+628${randomInt(100000000, 999999999)}`, email = `approval-${id}@example.com`;
    await resources.db.insert(users).values({ id, userType: 'STAFF', displayName: 'Approval test owner', whatsappNumber: number, email });
    await resources.db.insert(userRoles).values({ id: assignmentId, userId: id, roleId: ownerRoleId, scopeType: 'GLOBAL' });
    await resources.db.insert(devices).values({ id: deviceId, userId: id, name: 'Approval test', platform: 'test' });
    await resources.db.insert(sessions).values({ id: sessionId, userId: id, deviceId, tokenHash: hashToken(token, config.tokenSecret), kind: 'ACCOUNT', verificationLevel: 'VERIFIED', expiresAt: new Date(Date.now() + 3_600_000) });
    const result = { id, sessionId, token, assignmentId, number };
    const challenge = await request(result, 'POST', '/auth/step-up/request', {});
    expect(challenge.statusCode, challenge.body).toBe(202);
    const verified = await request(result, 'POST', '/auth/step-up/verify', { challenge_id: challenge.json().data.challenge_id, code: codes.get(email) });
    expect(verified.statusCode, verified.body).toBe(200);
    return result;
  }
  async function fixture() {
    const a = await actor(), b = await actor();
    const targetId = randomUUID();
    await resources.db.insert(users).values({ id: targetId, userType: 'STAFF', displayName: 'Original target', whatsappNumber: `+628${randomInt(100000000, 999999999)}` });
    const payload = { display_name: 'Approved target', reason: 'Approved test change' };
    const key = randomUUID(), path = `/owner/users/${targetId}`;
    const proposed = await request(a, 'PATCH', path, payload, key);
    expect(proposed.statusCode, proposed.body).toBe(202);
    return { a, b, targetId, payload, key, path, preview: proposed.json().data as { action_request_id: string; evidence_refs: string[]; status: string } };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const decide = (f: Fixture, who = f.b, action = 'approve', payload: unknown = { reason: 'Independent review complete', evidence_refs: f.preview.evidence_refs }, key = randomUUID()) => request(who, 'POST', `/ai/action-requests/${f.preview.action_request_id}/${action}`, payload, key);
  const row = async (f: Fixture) => (await resources.db.select().from(aiActionRequests).where(eq(aiActionRequests.id, f.preview.action_request_id)))[0]!;
  async function unchanged(f: Fixture) {
    const [target] = await resources.db.select().from(users).where(eq(users.id, f.targetId));
    expect(target!.displayName).toBe('Original target');
    expect((await row(f)).status).toBe('PENDING_APPROVAL');
    expect(await resources.db.select().from(aiActionApprovals).where(eq(aiActionApprovals.requestId, f.preview.action_request_id))).toHaveLength(0);
  }
  beforeAll(async () => {
    await migrate(resources.db, { migrationsFolder: './migrations' });
    await resources.db.insert(roles).values({ code: 'OWNER', name: 'Owner' }).onConflictDoNothing();
    ownerRoleId = (await resources.db.select().from(roles).where(eq(roles.code, 'OWNER')))[0]!.id;
    for (const key of PERMISSION_KEYS) {
      await resources.db.insert(permissions).values({ code: key, resource: key.slice(0, key.lastIndexOf('.')), action: key.slice(key.lastIndexOf('.') + 1), scope: key.endsWith('.own') ? 'SELF' : 'GLOBAL' }).onConflictDoNothing();
      const permission = (await resources.db.select().from(permissions).where(eq(permissions.code, key)))[0]!;
      await resources.db.insert(rolePermissions).values({ roleId: ownerRoleId, permissionId: permission.id }).onConflictDoNothing();
    }
    app = await buildApp(config, { emailFetcher });
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); });

  it('Owner B approves Owner A proposal after JSONB serialization with one audited execution', async () => {
    const f = await fixture();
    const response = await decide(f);
    expect(response.statusCode, response.body).toBe(200); expect(response.json().data.status).toBe('EXECUTED');
    const [target] = await resources.db.select().from(users).where(eq(users.id, f.targetId));
    expect(target!.displayName).toBe('Approved target');
    const evidence = await resources.db.select().from(auditLogs).where(and(eq(auditLogs.entityId, f.targetId), eq(auditLogs.action, 'rbac.executed')));
    expect(evidence).toHaveLength(1); expect(evidence[0]!.actorId).toBe(f.b.id);
  });
  it('Owner B rejects without business mutation', async () => {
    const f = await fixture(); const response = await decide(f, f.b, 'reject');
    expect(response.statusCode, response.body).toBe(200); expect(response.json().data.status).toBe('REJECTED');
    const [target] = await resources.db.select().from(users).where(eq(users.id, f.targetId)); expect(target!.displayName).toBe('Original target');
  });
  it('blocks self approval', async () => {
    const f = await fixture(); const response = await decide(f, f.a);
    expect(response.statusCode).toBe(403); expect(response.json().error.code).toBe('SEGREGATION_OF_DUTIES'); await unchanged(f);
  });
  it('blocks beneficiary approval', async () => {
    const f = await fixture();
    const proposal = await request(f.a, 'PATCH', `/owner/users/${f.b.id}`, { status: 'INACTIVE', reason: 'Beneficiary test' });
    expect(proposal.statusCode, proposal.body).toBe(202);
    const data = proposal.json().data;
    const response = await request(f.b, 'POST', `/ai/action-requests/${data.action_request_id}/approve`, { reason: 'Review access change', evidence_refs: data.evidence_refs });
    expect(response.statusCode).toBe(403); expect(response.json().error.code).toBe('SEGREGATION_OF_DUTIES');
  });
  it.each(['empty', 'fake', 'other', 'extra'] as const)('rejects %s evidence references', async kind => {
    const f = await fixture(); let refs: string[] = [];
    if (kind === 'fake') refs = [randomUUID()];
    if (kind === 'other') refs = (await fixture()).preview.evidence_refs;
    if (kind === 'extra') refs = [...f.preview.evidence_refs, randomUUID()];
    const response = await decide(f, f.b, 'approve', { reason: 'Independent review', evidence_refs: refs });
    expect(response.statusCode).toBe(kind === 'empty' ? 400 : 422); await unchanged(f);
  });
  it.each(['after', 'before', 'metadata', 'actor', 'source', 'command'] as const)('rejects altered %s evidence content', async kind => {
    const f = await fixture(), evidenceId = f.preview.evidence_refs[0]!;
    if (kind === 'after') await resources.db.update(auditLogs).set({ afterData: { status: 'PENDING_APPROVAL' } }).where(eq(auditLogs.id, evidenceId));
    if (kind === 'before') await resources.db.update(auditLogs).set({ beforeData: {} }).where(eq(auditLogs.id, evidenceId));
    if (kind === 'metadata') await resources.db.update(auditLogs).set({ metadata: {} }).where(eq(auditLogs.id, evidenceId));
    if (kind === 'actor') await resources.db.update(auditLogs).set({ actorId: f.b.id }).where(eq(auditLogs.id, evidenceId));
    if (kind === 'source') await resources.db.update(auditLogs).set({ source: 'system' }).where(eq(auditLogs.id, evidenceId));
    if (kind === 'command') await resources.db.update(aiActionRequests).set({ command: { ...(await row(f)).command as object, display_name: 'Tampered command' } }).where(eq(aiActionRequests.id, f.preview.action_request_id));
    const response = await decide(f); expect(response.statusCode, response.body).toBe(422); expect(response.json().error.code).toBe('INVALID_EVIDENCE'); await unchanged(f);
  });
  it.each(['expiry', 'target', 'permission-version', 'policy', 'requester-revoked', 'requester-permission', 'approver-revoked', 'approver-elevation'] as const)('blocks stale %s', async kind => {
    const f = await fixture();
    if (kind === 'expiry') await resources.db.update(aiActionRequests).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(aiActionRequests.id, f.preview.action_request_id));
    if (kind === 'target') await resources.db.update(users).set({ permissionsVersion: randomUUID() }).where(eq(users.id, f.targetId));
    if (kind === 'permission-version') await resources.db.update(users).set({ permissionsVersion: randomUUID() }).where(eq(users.id, f.a.id));
    if (kind === 'policy') await resources.db.update(aiActionRequests).set({ policyVersion: 'retired-policy' }).where(eq(aiActionRequests.id, f.preview.action_request_id));
    if (kind === 'requester-revoked') await resources.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, f.a.sessionId));
    if (kind === 'requester-permission') await resources.db.update(userRoles).set({ status: 'REVOKED', revokedAt: new Date() }).where(eq(userRoles.id, f.a.assignmentId));
    if (kind === 'approver-revoked') await resources.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, f.b.sessionId));
    if (kind === 'approver-elevation') await resources.db.update(sessions).set({ elevatedUntil: new Date(Date.now() - 1000) }).where(eq(sessions.id, f.b.sessionId));
    const response = await decide(f); expect(kind === 'policy' ? [404] : [401, 403, 409], response.body).toContain(response.statusCode); await unchanged(f);
  });
  // 22 Des 2026: the portal reads 401 as "you are signed out" and ELEVATION_REQUIRED as "enter your PIN". Neither is about the approver when it is the requester who left, so the approver must not be logged out or asked for a PIN that cannot help.
  it.each(['signed out', 'lost the permission', 'let the verification lapse'] as const)('tells the approver the request is stale when the requester %s', async kind => {
    const f = await fixture();
    if (kind === 'signed out') await resources.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, f.a.sessionId));
    if (kind === 'lost the permission') await resources.db.update(userRoles).set({ status: 'REVOKED', revokedAt: new Date() }).where(eq(userRoles.id, f.a.assignmentId));
    if (kind === 'let the verification lapse') await resources.db.update(sessions).set({ elevatedUntil: new Date(Date.now() - 1000) }).where(eq(sessions.id, f.a.sessionId));
    const response = await decide(f);
    expect(response.statusCode, response.body).toBe(409); expect(response.json().error.code).toBe('STALE_REQUEST'); await unchanged(f);
  });
  it('gives the approver the full 15 minutes, also when the access token of the requester is about to end', async () => {
    const f = await fixture();
    await resources.db.update(sessions).set({ expiresAt: new Date(Date.now() + 60_000) }).where(eq(sessions.id, f.a.sessionId));
    const proposed = await request(f.a, 'PATCH', f.path, { display_name: 'Another name', reason: 'Approved test change' });
    expect(proposed.statusCode, proposed.body).toBe(202);
    const minutes = (Date.parse(proposed.json().data.expires_at) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14); expect(minutes).toBeLessThanOrEqual(15);
  });
  it('replays original proposal after execution and rejects changed payload', async () => {
    const f = await fixture(); expect((await decide(f)).statusCode).toBe(200);
    const replay = await request(f.a, 'PATCH', f.path, { reason: f.payload.reason, display_name: f.payload.display_name }, f.key);
    expect(replay.statusCode, replay.body).toBe(202); expect(replay.json().data).toEqual(f.preview);
    const conflict = await request(f.a, 'PATCH', f.path, { ...f.payload, display_name: 'Different payload' }, f.key);
    expect(conflict.statusCode).toBe(409); expect(conflict.json().error.code).toBe('IDEMPOTENCY_CONFLICT');
  });
  it('scopes same idempotency key to actor and path', async () => {
    const f = await fixture();
    const otherActor = await request(f.b, 'PATCH', f.path, f.payload, f.key);
    expect(otherActor.statusCode).toBe(202); expect(otherActor.json().data.action_request_id).not.toBe(f.preview.action_request_id);
    const otherPath = await request(f.a, 'PATCH', `/owner/users/${f.b.id}`, f.payload, f.key);
    expect(otherPath.statusCode).toBe(202); expect(otherPath.json().data.action_request_id).not.toBe(f.preview.action_request_id);
  });
  it('concurrent identical proposal returns one stored response', async () => {
    const f = await fixture(), key = randomUUID();
    const responses = await Promise.all([request(f.a, 'PATCH', f.path, f.payload, key), request(f.a, 'PATCH', f.path, f.payload, key)]);
    expect(responses.map(r => r.statusCode)).toEqual([202, 202]); expect(responses[0]!.json().data).toEqual(responses[1]!.json().data);
  });
  it('concurrent conflicting proposal executes only the winning payload', async () => {
    const f = await fixture(), key = randomUUID();
    const responses = await Promise.all([request(f.a, 'PATCH', f.path, f.payload, key), request(f.a, 'PATCH', f.path, { ...f.payload, display_name: 'Conflict' }, key)]);
    expect(responses.map(r => r.statusCode).sort()).toEqual([202, 409]);
  });
  it('concurrent identical decisions execute once and replay exact response', async () => {
    const f = await fixture(), key = randomUUID();
    const payload = { reason: 'Concurrent independent approval', evidence_refs: f.preview.evidence_refs };
    const responses = await Promise.all([decide(f, f.b, 'approve', payload, key), decide(f, f.b, 'approve', payload, key)]);
    expect(responses.map(r => r.statusCode)).toEqual([200, 200]); expect(responses[0]!.json().data).toEqual(responses[1]!.json().data);
    const approvals = await resources.db.select().from(aiActionApprovals).where(eq(aiActionApprovals.requestId, f.preview.action_request_id)); expect(approvals).toHaveLength(1);
    const replay = await decide(f, f.b, 'approve', payload, key); expect(replay.json().data).toEqual(responses[0]!.json().data);
    const conflict = await decide(f, f.b, 'approve', { ...payload, reason: 'Altered decision' }, key); expect(conflict.statusCode).toBe(409); expect(conflict.json().error.code).toBe('IDEMPOTENCY_CONFLICT');
  });
  it('two different decision keys cannot execute twice', async () => {
    const f = await fixture(); const responses = await Promise.all([decide(f), decide(f)]);
    expect(responses.map(r => r.statusCode).sort()).toEqual([200, 409]);
    expect(await resources.db.select().from(aiActionApprovals).where(eq(aiActionApprovals.requestId, f.preview.action_request_id))).toHaveLength(1);
  });
  it('legacy idempotency without result fails closed rather than replaying mutable state', async () => {
    const f = await fixture(); await resources.db.update(rbacIdempotency).set({ result: null }).where(and(eq(rbacIdempotency.actorId, f.a.id), eq(rbacIdempotency.key, f.key)));
    const replay = await request(f.a, 'PATCH', f.path, f.payload, f.key); expect(replay.statusCode).toBe(409); expect(replay.json().error.code).toBe('INVALID_STATE'); await unchanged(f);
  });
});
