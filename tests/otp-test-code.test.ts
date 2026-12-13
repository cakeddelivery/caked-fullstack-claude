import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomInt } from 'node:crypto';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { roles } from '../src/db/schema.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)('Fixed OTP for staging test numbers', () => {
  const testNumber = `+628${randomInt(100000000, 999999999)}`;
  const otherNumber = `+628${randomInt(100000000, 999999999)}`;
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  const post = (url: string, payload: unknown) => app.inject({ method: 'POST', remoteAddress: '127.0.9.1', url: `/api/v1/auth/${url}`, payload: JSON.stringify(payload), headers: { 'content-type': 'application/json' } });
  beforeAll(async () => {
    if (!databaseUrl?.includes('auth_test')) throw new Error('Integration tests require a dedicated auth_test database');
    await migrate(resources.db, { migrationsFolder: './migrations' });
    await resources.db.insert(roles).values({ code: 'CUSTOMER', name: 'Customer' }).onConflictDoNothing();
    // No OTP provider is configured: only the listed number can get a code, and it never goes through a provider.
    app = await buildApp({ databaseUrl: databaseUrl!, nodeEnv: 'test', host: '127.0.0.1', port: 3001, allowedOrigin: 'http://localhost:3001', tokenSecret: 'test-only-secret-longer-than-thirty-two-characters', otpTtlSeconds: 300, sessionTtlSeconds: 3600, otpTestCode: '123456', otpTestNumbers: [testNumber] });
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); });
  it('logs in the listed number with the fixed code and refuses every other number', async () => {
    const requested = await post('otp/request', { whatsapp_number: testNumber, purpose: 'LOGIN' });
    expect(requested.statusCode).toBe(202);
    const verified = await post('otp/verify', { challenge_id: requested.json().data.challenge_id, otp: '123456', device: { name: 'Test device', platform: 'test' } });
    expect(verified.statusCode).toBe(200);
    expect((await post('otp/request', { whatsapp_number: otherNumber, purpose: 'LOGIN' })).statusCode).toBe(502);
  });
});

import { loadConfig } from '../src/config/env.js';
describe('Fixed OTP guard', () => {
  const base = { TOKEN_SECRET: 'test-only-secret-longer-than-thirty-two-characters', DATABASE_URL: 'postgres://x:y@localhost:5432/z', NODE_ENV: 'production', OTP_TEST_CODE: '123456', OTP_TEST_NUMBERS: '0812345678' };
  it('refuses to start on a production host with a test code', () => {
    expect(() => loadConfig({ ...base, ALLOWED_ORIGIN: 'https://app.caked.id' })).toThrow('staging');
  });
});
