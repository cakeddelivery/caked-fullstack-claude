import type { FastifyRequest } from 'fastify';
import { count, gt } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { otpChallenges } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';

/**
 * Anti-abuse budget for customer WhatsApp codes (audit 27 Okt 2026, #2). The customer forms accept any number, so besides
 * the per-number cooldown and the per-minute IP limit there is a per-IP hourly/daily cap and a total daily cap across all
 * numbers, so nobody can burn the Fonnte quota or get the sender number flagged as spam. The per-IP counters live in
 * memory (one app process; a restart only resets them); the total comes from the database.
 */
export interface CustomerOtpLimits { perIpHour: number; perIpDay: number; totalDay: number }
export const defaultCustomerOtpLimits: CustomerOtpLimits = { perIpHour: 8, perIpDay: 20, totalDay: 300 };

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

export function createCustomerOtpGuard(db: Database, limits: CustomerOtpLimits, onTotalCapReached: (total: number) => void) {
  const hits = new Map<string, number[]>();
  let lastWarnedAt = 0;
  return async function assertCustomerOtpBudget(request: FastifyRequest): Promise<void> {
    const now = Date.now();
    const recent = (hits.get(request.ip) ?? []).filter((at) => now - at < DAY_MS);
    if (recent.length >= limits.perIpDay || recent.filter((at) => now - at < HOUR_MS).length >= limits.perIpHour) {
      hits.set(request.ip, recent);
      throw new AppError(429, 'RATE_LIMITED', 'Terlalu banyak permintaan kode dari jaringan ini. Coba lagi nanti.');
    }
    const [row] = await db.select({ total: count() }).from(otpChallenges).where(gt(otpChallenges.issuedAt, new Date(now - DAY_MS)));
    if ((row?.total ?? 0) >= limits.totalDay) {
      if (now - lastWarnedAt > HOUR_MS) { lastWarnedAt = now; onTotalCapReached(row!.total); }
      throw new AppError(429, 'RATE_LIMITED', 'Permintaan kode hari ini sudah mencapai batas. Coba lagi besok.');
    }
    recent.push(now);
    hits.set(request.ip, recent);
    if (hits.size > 5000) for (const [ip, list] of hits) if (list.every((at) => now - at >= DAY_MS)) hits.delete(ip);
  };
}
