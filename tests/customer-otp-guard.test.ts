import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { createDatabase } from '../src/db/client.js';
import { count, eq } from 'drizzle-orm';
import { auditLogs, otpChallenges } from '../src/db/schema.js';
import { CUSTOMER_OTP_ACTION, createCustomerOtpGuard } from '../src/modules/auth/customer-otp-guard.js';
import { prepareDatabase, requireTestDatabase, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();
// Counters now live in the database, so each run uses its own addresses.
const run = Math.floor(Math.random() * 200) + 20;
const as = (ip: string) => ({ ip: ip.replace(/^10\.0\./, '10.' + run + '.') }) as FastifyRequest;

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

  it('caps the total customer codes in 24 hours, counts customers only, and raises the warning once', async () => {
    const [base] = await resources.db.select({ total: count() }).from(auditLogs).where(eq(auditLogs.action, CUSTOMER_OTP_ACTION));
    const warned: number[] = [];
    const guard = createCustomerOtpGuard(resources.db, { perIpHour: 50, perIpDay: 50, totalDay: base!.total + 2 }, (total) => warned.push(total));
    // Staff codes (otp_challenges) must not use up the customer budget.
    await resources.db.insert(otpChallenges).values([1, 2, 3].map(() => ({ id: crypto.randomUUID(), whatsappNumber: uniquePhone(), purpose: 'LOGIN', codeHash: 'x', expiresAt: new Date(Date.now() + 300_000) })));
    await guard(as('10.0.1.1')); await guard(as('10.0.1.2'));
    await expect(guard(as('10.0.1.3'))).rejects.toMatchObject({ statusCode: 429, code: 'RATE_LIMITED' });
    await expect(guard(as('10.0.1.4'))).rejects.toMatchObject({ statusCode: 429 });
    expect(warned).toHaveLength(1);
  });

  it('keeps the per-IP counters across a new guard instance (restart)', async () => {
    const limits = { perIpHour: 1, perIpDay: 50, totalDay: 100_000 };
    await createCustomerOtpGuard(resources.db, limits, () => undefined)(as('10.0.2.1'));
    await expect(createCustomerOtpGuard(resources.db, limits, () => undefined)(as('10.0.2.1'))).rejects.toMatchObject({ statusCode: 429 });
  });
});
