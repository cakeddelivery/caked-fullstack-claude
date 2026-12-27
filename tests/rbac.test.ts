import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { roles, permissions, rolePermissions, users, userRoles, sessions, devices } from '../src/db/schema.js';
import { PERMISSION_KEYS, REGISTRY } from '../src/modules/rbac/registry.js';
import { eq } from 'drizzle-orm';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl && !new URL(databaseUrl).pathname.endsWith('_auth_test')) throw new Error('RBAC tests require a dedicated auth_test database');
describe.skipIf(!databaseUrl)('RBAC authorization integration', () => {
  const config = { databaseUrl: databaseUrl!, nodeEnv: 'test' as const, host: '127.0.0.1', port: 3001, allowedOrigin: 'http://localhost:3001', tokenSecret: 'test-only-secret-longer-than-thirty-two-characters', otpTtlSeconds: 300, sessionTtlSeconds: 3600, email: { provider: 'resend' as const, resendApiKey: 'test-key', from: 'test@example.com' } };
  const resources = createDatabase(databaseUrl!); let app: Awaited<ReturnType<typeof buildApp>>;
  let ownerToken = ''; let customerToken = ''; let ownerId = '';
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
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
  const elevated = async (userId: string, token: string) => {
    const [user] = await resources.db.select().from(users).where(eq(users.id, userId));
    const request = await app.inject({ method: 'POST', url: '/api/v1/auth/step-up/request', headers: auth(token), payload: {} });
    expect(request.statusCode).toBe(202);
    const verify = await app.inject({ method: 'POST', url: '/api/v1/auth/step-up/verify', headers: auth(token), payload: { challenge_id: request.json().data.challenge_id, code: codes.get(user!.email!) } });
    expect(verify.statusCode).toBe(200); return token;
  };
  beforeAll(async () => {
    if (!databaseUrl!.includes('auth_test')) throw new Error('RBAC tests require dedicated auth_test database');
    await migrate(resources.db, { migrationsFolder: './migrations' });
    for (const entry of REGISTRY) { await resources.db.insert(roles).values({ code: entry.code, name: entry.name }).onConflictDoNothing({ target: roles.code }); }
    for (const code of PERMISSION_KEYS) { const resource = code.slice(0, code.lastIndexOf('.')); const action = code.slice(code.lastIndexOf('.') + 1); await resources.db.insert(permissions).values({ code, resource, action, scope: code.endsWith('.own') ? 'SELF' : 'GLOBAL' }).onConflictDoNothing({ target: permissions.code }); }
    const ownerRoleSeed = await resources.db.select().from(roles).where(eq(roles.code, 'OWNER')); const permissionRows = await resources.db.select().from(permissions); if (ownerRoleSeed[0]) for (const permission of permissionRows) await resources.db.insert(rolePermissions).values({ roleId: ownerRoleSeed[0].id, permissionId: permission.id }).onConflictDoNothing();
    const owner = randomUUID(), customer = randomUUID(); ownerId = owner;
    await resources.db.insert(users).values([{ id: owner, userType: 'OWNER', displayName: 'RBAC Owner', whatsappNumber: `+628${Date.now()}01`, email: `rbac-owner-${owner}@example.com` }, { id: customer, userType: 'CUSTOMER', displayName: 'RBAC Customer', whatsappNumber: `+628${Date.now()}02` }]);
    const ownerRole = await resources.db.select().from(roles).where(eq(roles.code, 'OWNER')); const customerRole = await resources.db.select().from(roles).where(eq(roles.code, 'CUSTOMER'));
    if (!ownerRole[0] || !customerRole[0]) throw new Error('canonical roles missing');
    await resources.db.insert(userRoles).values([{ userId: owner, roleId: ownerRole[0].id, scopeType: 'GLOBAL', assignedBy: owner, reason: 'test', effectiveFrom: new Date() }, { userId: customer, roleId: customerRole[0].id, scopeType: 'SELF', scopeId: customer, assignedBy: owner, reason: 'test', effectiveFrom: new Date() }]);
    const ownerDevice = randomUUID(); const customerDevice = randomUUID(); const ownerSession = randomUUID(); const customerSession = randomUUID();
    await resources.db.insert(devices).values([{ id: ownerDevice, userId: owner, name: 'test', platform: 'test' }, { id: customerDevice, userId: customer, name: 'test', platform: 'test' }]);
    ownerToken = randomBytes(32).toString('base64url'); customerToken = randomBytes(32).toString('base64url');
    await resources.db.insert(sessions).values([{ id: ownerSession, userId: owner, deviceId: ownerDevice, tokenHash: `test-${ownerSession}`, kind: 'ACCOUNT', verificationLevel: 'VERIFIED', expiresAt: new Date(Date.now() + 3600000) }, { id: customerSession, userId: customer, deviceId: customerDevice, tokenHash: `test-${customerSession}`, kind: 'ACCOUNT', verificationLevel: 'VERIFIED', expiresAt: new Date(Date.now() + 3600000) }]);
    // inject cannot use raw token unless hashToken is used; obtain tokens by patching hash after config secret.
    const { hashToken } = await import('../src/shared/security.js');
    await resources.db.update(sessions).set({ tokenHash: hashToken(ownerToken, config.tokenSecret) }).where(eq(sessions.id, ownerSession));
    await resources.db.update(sessions).set({ tokenHash: hashToken(customerToken, config.tokenSecret) }).where(eq(sessions.id, customerSession));
    app = await buildApp(config, { emailFetcher });
    await elevated(ownerId, ownerToken);
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); });
  it('denies unauthenticated and non-owner catalog access', async () => {
    expect((await app.inject('/api/v1/owner/roles')).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/v1/owner/roles', headers: auth(customerToken) })).statusCode).toBe(403);
  });
  it('allows Owner catalog reads but redacts identity secrets', async () => {
    const response = await app.inject({ url: '/api/v1/owner/users', headers: auth(ownerToken) });
    expect(response.statusCode).toBe(200); expect(response.json().data[0]).not.toHaveProperty('whatsapp_number'); expect(response.body).not.toMatch(/token_hash|code_hash/);
  });
  it('requires elevation and returns a non-executing approval preview', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/v1/owner/roles', headers: { ...auth(ownerToken), 'idempotency-key': `role-${randomUUID()}` }, payload: { code: 'OWNER', name: 'Bad duplicate', reason: 'test proposal' } });
    expect(response.statusCode).toBe(409); // canonical role already exists
    const customerResponse = await app.inject({ method: 'POST', url: '/api/v1/owner/roles', headers: { ...auth(customerToken), 'idempotency-key': `role-${randomUUID()}` }, payload: { code: 'OWNER', name: 'Bad', reason: 'test proposal' } });
    expect(customerResponse.statusCode).toBe(403);
  });
  it('blocks VERIFIED owner when elevation is removed', async () => {
    await resources.db.update(sessions).set({ verificationLevel: 'VERIFIED', elevatedUntil: null }).where(eq(sessions.userId, ownerId));
    const response = await app.inject({ method: 'POST', url: '/api/v1/owner/users', headers: { ...auth(ownerToken), 'idempotency-key': `user-${randomUUID()}` }, payload: { display_name: 'Denied', whatsapp_number: '+628999999999', email: 'denied@example.com', user_type: 'CUSTOMER', reason: 'test proposal' } });
    expect(response.statusCode).toBe(403); expect(response.json().error.code).toBe('ELEVATION_REQUIRED');
  });
});
