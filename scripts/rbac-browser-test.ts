import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { createDatabase } from '../src/db/client.js';
import { users, roles, permissions, rolePermissions, userRoles, sessions } from '../src/db/schema.js';
import { REGISTRY, PERMISSION_KEYS } from '../src/modules/rbac/registry.js';
import { buildApp } from '../src/app.js';
const databaseUrl = process.env.TEST_DATABASE_URL;
if (process.env.NODE_ENV !== 'test' || !databaseUrl || !new URL(databaseUrl).pathname.endsWith('_auth_test')) throw Error('Requires NODE_ENV=test and dedicated _auth_test database');
const resources = createDatabase(databaseUrl);
await migrate(resources.db, { migrationsFolder: './migrations' });
for (const role of REGISTRY) await resources.db.insert(roles).values({ code: role.code, name: role.name }).onConflictDoNothing();
for (const code of PERMISSION_KEYS) await resources.db.insert(permissions).values({ code, resource: code.slice(0, code.lastIndexOf('.')), action: code.slice(code.lastIndexOf('.') + 1), scope: 'GLOBAL' }).onConflictDoNothing();
const [ownerRole] = await resources.db.select().from(roles).where(eq(roles.code, 'OWNER'));
const [customerRole] = await resources.db.select().from(roles).where(eq(roles.code, 'CUSTOMER'));
for (const permission of await resources.db.select().from(permissions)) if (PERMISSION_KEYS.includes(permission.code as typeof PERMISSION_KEYS[number])) await resources.db.insert(rolePermissions).values({ roleId: ownerRole!.id, permissionId: permission.id }).onConflictDoNothing();
const fixtures: { id: string; name: string; phone: string }[] = [];
for (const [index, name] of ['Owner A', 'Owner B', 'Customer'].entries()) {
  const id = randomUUID(), phone = `+628${Date.now().toString().slice(-10)}${index}`;
  await resources.db.insert(users).values({ id, displayName: `QA ${name}`, whatsappNumber: phone, userType: index === 2 ? 'CUSTOMER' : 'OWNER' });
  await resources.db.insert(userRoles).values({ userId: id, roleId: index === 2 ? customerRole!.id : ownerRole!.id, scopeType: index === 2 ? 'SELF' : 'GLOBAL', scopeId: index === 2 ? id : null, assignedBy: id, reason: 'Isolated local browser QA' });
  fixtures.push({ id, name, phone });
}
const codes = new Map<string, string>();
const provider = createServer(async (req, res) => { let body = ''; for await (const chunk of req) body += String(chunk); const value = JSON.parse(body) as { to: string; code: string }; codes.set(value.to, value.code); res.writeHead(200).end('{}'); });
provider.listen(0, '127.0.0.1'); await once(provider, 'listening');
const app = await buildApp({ databaseUrl, nodeEnv: 'test', host: '127.0.0.1', port: 3002, allowedOrigin: 'http://127.0.0.1:3002', tokenSecret: 'isolated-qa-only-secret-never-use-in-production', otpProviderUrl: `http://127.0.0.1:${(provider.address() as AddressInfo).port}`, otpProviderToken: 'qa-only', otpTtlSeconds: 300, sessionTtlSeconds: 3600 });
let fault = '';
app.get('/qa', async (_req, reply) => reply.type('text/html').send(`<html><body><h1>Isolated RBAC QA fixtures</h1><p>Test database only. Reload after OTP request.</p>${fixtures.map(f => `<p>${f.name}: ${f.phone} OTP: ${codes.get(f.phone) ?? 'not requested'}</p>`).join('')}<p>Next catalog fault: ${fault || 'none'}</p><form method="post" action="/qa/fault"><button name="mode" value="500">500 once</button><button name="mode" value="403">403 once</button><button name="mode" value="delay">Delay once</button><button name="mode" value="empty">Empty once</button></form><a href="/">Open application</a></body></html>`));
app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(String(body)))));
app.post('/qa/fault', async (req, reply) => { fault = String((req.body as { mode?: string }).mode); return reply.redirect('/qa'); });
app.addHook('onRequest', async (req, reply) => {
  if (req.method !== 'GET' || !req.url.startsWith('/api/v1/owner/users') || !fault) return;
  const mode = fault; fault = '';
  if (mode === 'delay') await new Promise(resolve => setTimeout(resolve, 2000));
  else if (mode === 'empty') return reply.send({ data: [], meta: { pagination: { has_more: false, next_cursor: null } } });
  else return reply.code(Number(mode)).send({ error: { code: 'QA_FAULT', message: 'Isolated QA catalog failure' } });
});
await app.listen({ host: '127.0.0.1', port: 3002 });
console.info('Isolated RBAC QA http://127.0.0.1:3002/qa');
async function stop() { await resources.db.update(sessions).set({ revokedAt: new Date() }).where(inArray(sessions.userId, fixtures.map(f => f.id))); await app.close(); provider.close(); await resources.client.end(); process.exit(0); }
process.once('SIGINT', () => { void stop(); }); process.once('SIGTERM', () => { void stop(); });
