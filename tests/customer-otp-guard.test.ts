import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { createDatabase } from '../src/db/client.js';
import { otpChallenges } from '../src/db/schema.js';
import { createCustomerOtpGuard } from '../src/modules/auth/customer-otp-guard.js';
import { prepareDatabase, requireTestDatabase, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();
const as = (ip: string) => ({ ip }) as FastifyRequest;

describe.skipIf(!databaseUrl)('Customer WhatsApp code budget (audit 27 Okt 2026, #2)', () => {
  const resources = createDatabase(databaseUrl!);
  beforeAll(async () => { await prepareDatabase(resources.db); });
  afterAll(async () => { await resources.client.end(); });

  it('caps requests per IP per hour and per day, independent of other IPs', async () => {
    const guard = createCustomerOtpGuard(resources.db, { perIpHour: 2, perIpDay: 50, totalDay: 1000 }, () => undefined);
    await guard(as('10.0.0.1')); await guard(as('10.0.0.1'));
    await expect(guard(as('10.0.0.1'))).rejects.toMatchObject({ statusCode: 429, code: 'RATE_LIMITED' });
    await expect(guard(as('10.0.0.2'))).resolves.toBeUndefined();
    const daily = createCustomerOtpGuard(resources.db, { perIpHour: 50, perIpDay: 1, totalDay: 1000 }, () => undefined);
    await daily(as('10.0.0.3'));
    await expect(daily(as('10.0.0.3'))).rejects.toMatchObject({ statusCode: 429 });
  });

  it('caps the total codes issued in 24 hours and raises the warning once', async () => {
    await resources.db.insert(otpChallenges).values([1, 2, 3].map(() => ({ id: crypto.randomUUID(), whatsappNumber: uniquePhone(), purpose: 'LOGIN', codeHash: 'x', expiresAt: new Date(Date.now() + 300_000) })));
    const warned: number[] = [];
    const guard = createCustomerOtpGuard(resources.db, { perIpHour: 50, perIpDay: 50, totalDay: 3 }, (total) => warned.push(total));
    await expect(guard(as('10.0.1.1'))).rejects.toMatchObject({ statusCode: 429, code: 'RATE_LIMITED' });
    await expect(guard(as('10.0.1.2'))).rejects.toMatchObject({ statusCode: 429 });
    expect(warned).toHaveLength(1);
  });
});
