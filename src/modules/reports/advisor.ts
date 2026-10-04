import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { FinanceAdvisorError, type FinanceAdvisor } from '../../adapters/finance-advisor.js';
import type { Database } from '../../db/client.js';
import { drivers, operatingExpenses, users } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { businessDate } from '../../shared/time.js';
import { cashBalanceAsOf, monthlySeries } from './accounting.js';

const askSchema = z.object({ question: z.string().trim().min(3).max(500) }).strict();

export function createAdvisorService(db: Database, advisor: FinanceAdvisor | null) {
  return {
    async ask(principal: Principal, question: string) {
      await authorize(db, principal.userId, principal.sessionId, 'settlements.read.all');
      if (!advisor) throw new AppError(409, 'ADVISOR_UNAVAILABLE', 'Advisor AI belum aktif — admin server perlu mengisi ANTHROPIC_API_KEY.');
      const [series, cash, negativeDrivers, topExpenses] = await Promise.all([
        monthlySeries(db, 2),
        cashBalanceAsOf(db),
        db.select({ driver_code: drivers.driverCode, full_name: users.displayName, balance: drivers.balanceAmount }).from(drivers).innerJoin(users, sql`${users.id} = ${drivers.userId}`)
          .where(and(isNull(drivers.deletedAt), sql`${drivers.balanceAmount} < 0`)).orderBy(asc(drivers.balanceAmount)).limit(5),
        db.select({ category: operatingExpenses.category, total: sql<number>`coalesce(sum(${operatingExpenses.amount}), 0)::int` }).from(operatingExpenses)
          .where(and(isNull(operatingExpenses.deletedAt), isNull(operatingExpenses.voidedAt), sql`${operatingExpenses.expenseDate} >= ${businessDate().slice(0, 7) + '-01'}`)).groupBy(operatingExpenses.category).orderBy(sql`2 desc`).limit(5),
      ]);
      const snapshot = { current_month: series.at(-1), previous_month: series.at(-2) ?? null, cash_balance: cash, negative_balance_drivers: negativeDrivers, top_operating_expenses_this_month: topExpenses };
      let answer: string;
      try {
        answer = await advisor.ask(question, snapshot);
      } catch (error) {
        const code = error instanceof FinanceAdvisorError ? error.code : 'PROVIDER_ERROR';
        throw new AppError(code === 'TIMEOUT' ? 504 : 502, 'ADVISOR_FAILED', 'Advisor AI tidak dapat menjawab saat ini. Coba lagi sebentar lagi.');
      }
      return { answer };
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
export function registerAdvisorRoutes(app: FastifyInstance, db: Database, advisor: FinanceAdvisor | null, authenticate: Authenticate) {
  const service = createAdvisorService(db, advisor);
  app.post('/api/v1/admin/reports/advisor', async (request) => {
    const input = askSchema.parse(request.body);
    const result = await service.ask(await authenticate(request), input.question);
    return { data: result, meta: { request_id: request.id } };
  });
}
