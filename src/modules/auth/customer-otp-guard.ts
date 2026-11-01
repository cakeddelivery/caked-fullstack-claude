import type { FastifyRequest } from 'fastify';
import { and, count, eq, gt, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { auditLogs } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';

/**
 * Anti-abuse budget for customer WhatsApp codes (audit 27 Okt 2026, #2; audit 31 Okt 2026, N1). The customer forms accept any
 * number, so besides the per-number cooldown and the per-minute IP limit there is a per-IP hourly/daily cap and a total daily
 * cap. Every admitted request leaves one audit row (`customer.otp.requested`, with the IP), so the counters survive a restart
 * or deploy, and the total counts customer requests only: staff, driver and merchant codes neither use up nor are blocked by it.
 * Rejected requests write nothing, so an attacker cannot grow the table.
 */
export interface CustomerOtpLimits { perIpHour: number; perIpDay: number; totalDay: number }
export const defaultCustomerOtpLimits: CustomerOtpLimits = { perIpHour: 8, perIpDay: 20, totalDay: 300 };
export const CUSTOMER_OTP_ACTION = 'customer.otp.requested';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

export function createCustomerOtpGuard(db: Database, limits: CustomerOtpLimits, onTotalCapReached: (total: number) => void) {
  let lastWarnedAt = 0;
  return async function assertCustomerOtpBudget(request: FastifyRequest): Promise<void> {
    const now = Date.now();
    const dayAgo = new Date(now - DAY_MS);
    const ipOf = sql`${auditLogs.metadata}->>'ip' = ${request.ip}`;
    const [ipDay] = await db.select({ total: count() }).from(auditLogs).where(and(eq(auditLogs.action, CUSTOMER_OTP_ACTION), gt(auditLogs.occurredAt, dayAgo), ipOf));
    const [ipHour] = await db.select({ total: count() }).from(auditLogs).where(and(eq(auditLogs.action, CUSTOMER_OTP_ACTION), gt(auditLogs.occurredAt, new Date(now - HOUR_MS)), ipOf));
    if ((ipDay?.total ?? 0) >= limits.perIpDay || (ipHour?.total ?? 0) >= limits.perIpHour) {
      throw new AppError(429, 'RATE_LIMITED', 'Terlalu banyak permintaan kode dari jaringan ini. Coba lagi nanti.');
    }
    const [all] = await db.select({ total: count() }).from(auditLogs).where(and(eq(auditLogs.action, CUSTOMER_OTP_ACTION), gt(auditLogs.occurredAt, dayAgo)));
    if ((all?.total ?? 0) >= limits.totalDay) {
      if (now - lastWarnedAt > HOUR_MS) { lastWarnedAt = now; onTotalCapReached(all!.total); }
      throw new AppError(429, 'RATE_LIMITED', 'Permintaan kode hari ini sudah mencapai batas. Coba lagi besok.');
    }
    await db.insert(auditLogs).values({ actorType: 'ANONYMOUS', actorId: null, source: 'system', action: CUSTOMER_OTP_ACTION, entityType: 'customer_otp', entityId: null, metadata: { ip: request.ip }, correlationId: request.id ?? 'customer-otp' });
  };
}
