import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database } from '../../db/client.js';
import { withIdempotency } from '../../shared/idempotency.js';
import { safeHash } from '../../shared/security.js';
import { pageQuery } from '../../shared/pagination.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { adjustmentSchema, closeOutSchema, allEntriesQuery, balanceListQuery, dailyCloseSchema, depositListQuery, depositReviewSchema, depositSchema, feeRuleSchema, ledgerQuery, merchantAdjustmentSchema, merchantBalanceListQuery, merchantSettlementRunSchema, rewardLevelSchema, topupCodeSchema, weeklyCloseSchema } from './contracts.js';
import { runDailyClose } from './daily-close.js';
import { runWeeklyMerchantSettlement } from './merchant-settlement.js';
import { runWeeklyAttendanceClose } from './weekly-attendance.js';
import { createFinanceService } from './service.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerFinanceRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate) {
  const service = createFinanceService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });
  const id = (params: unknown, name: string): string => z.object({ [name]: z.string().uuid() }).parse(params)[name]!;
  const key = (request: FastifyRequest): string | undefined => (typeof request.headers['idempotency-key'] === 'string' ? request.headers['idempotency-key'] : undefined);

  app.get('/api/v1/driver/wallet', async (request) => envelope(request, await service.wallet(await authenticate(request))));
  app.get('/api/v1/driver/wallet/ledger', async (request) => paged(request, await service.ownLedger(await authenticate(request), ledgerQuery.parse(request.query))));
  app.get('/api/v1/driver/deposits', async (request) => paged(request, await service.ownDeposits(await authenticate(request), pageQuery.parse(request.query))));
  app.post('/api/v1/driver/deposits/code', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request) =>
    envelope(request, await service.topupCode(await authenticate(request), topupCodeSchema.parse(request.body).amount)));
  app.post('/api/v1/driver/deposits', { bodyLimit: 1_800_000 }, async (request, reply: FastifyReply) => {
    const principal = await authenticate(request);
    const input = depositSchema.parse(request.body);
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/driver/deposits', key: key(request), payload: safeHash(JSON.stringify(input)) }, async () => ({
      status: 201, body: envelope(request, await service.submitDeposit(principal, input, request.id)),
    }));
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body);
  });

  app.get('/api/v1/admin/finance/deposits', async (request) => paged(request, await service.listDeposits(await authenticate(request), depositListQuery.parse(request.query))));
  app.post('/api/v1/admin/finance/deposits/:deposit_id/review', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.reviewDeposit(principal, id(request.params, 'deposit_id'), depositReviewSchema.parse(request.body), request.id));
  });
  app.get('/api/v1/admin/finance/balances', async (request) => paged(request, await service.listBalances(await authenticate(request), balanceListQuery.parse(request.query))));
  app.get('/api/v1/admin/finance/balance-entries', async (request) => paged(request, await service.allBalanceEntries(await authenticate(request), allEntriesQuery.parse(request.query))));
  app.get('/api/v1/admin/finance/drivers/:driver_id/ledger', async (request) => {
    const result = await service.driverLedger(await authenticate(request), id(request.params, 'driver_id'), pageQuery.parse(request.query));
    return { data: { driver: result.driver, entries: result.data }, meta: { request_id: request.id, page: result.page } };
  });
  app.post('/api/v1/admin/finance/drivers/:driver_id/adjustments', async (request, reply) => {
    const principal = await authenticate(request);
    const input = adjustmentSchema.parse(request.body);
    const driverId = id(request.params, 'driver_id');
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/admin/finance/drivers/' + driverId + '/adjustments', key: key(request), payload: input }, async () => ({
      status: 201, body: envelope(request, await service.adjust(principal, driverId, input, request.id)),
    }));
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body);
  });

  app.post('/api/v1/admin/finance/drivers/:driver_id/close-out', async (request, reply) => {
    const principal = await authenticate(request);
    const input = closeOutSchema.parse(request.body);
    const driverId = id(request.params, 'driver_id');
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/admin/finance/drivers/' + driverId + '/close-out', key: key(request), payload: input }, async () => ({
      status: 200, body: envelope(request, await service.closeOut(principal, driverId, input, request.id)),
    }));
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body);
  });

  app.get('/api/v1/admin/finance/rules', async (request) => envelope(request, await service.getRules(await authenticate(request))));
  app.put('/api/v1/admin/finance/rules/fees', async (request) => envelope(request, await service.updateFees(await authenticate(request), feeRuleSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/finance/rules/reward-levels', async (request, reply) => reply.code(201).send(envelope(request, await service.saveRewardLevel(await authenticate(request), null, rewardLevelSchema.parse(request.body), request.id))));
  app.put('/api/v1/admin/finance/rules/reward-levels/:level_id', async (request) => envelope(request, await service.saveRewardLevel(await authenticate(request), id(request.params, 'level_id'), rewardLevelSchema.parse(request.body), request.id)));

  app.get('/api/v1/admin/finance/daily-close', async (request) => envelope(request, await service.closeRuns(await authenticate(request))));
  app.post('/api/v1/admin/finance/daily-close', async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'settlements.adjust', true);
    const input = dailyCloseSchema.parse(request.body ?? {});
    return envelope(request, await runDailyClose(db, { date: input.business_date, trigger: 'MANUAL', runBy: actor.user.id, requestId: request.id }));
  });

  // Denda Bolos (Owner, 11 Okt 2026): weekly ON BID attendance close, Senin-Minggu, posted Minggu 23:59 WIB.
  app.get('/api/v1/admin/finance/weekly-attendance-close', async (request) => envelope(request, await service.weeklyAttendanceRuns(await authenticate(request))));
  app.post('/api/v1/admin/finance/weekly-attendance-close', async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'settlements.adjust', true);
    const input = weeklyCloseSchema.parse(request.body ?? {});
    return envelope(request, await runWeeklyAttendanceClose(db, { weekStartDate: input.week_start, trigger: 'MANUAL', runBy: actor.user.id, requestId: request.id }));
  });

  // ---- Merchant settlement (Owner decision, 27 Sep 2026): weekly billing, balance floor -50000 ------------------
  app.get('/api/v1/admin/finance/merchants', async (request) => paged(request, await service.listMerchantBalances(await authenticate(request), merchantBalanceListQuery.parse(request.query))));
  app.get('/api/v1/admin/finance/merchants/:merchant_id/settlements', async (request) => paged(request, await service.merchantSettlementHistory(await authenticate(request), id(request.params, 'merchant_id'), pageQuery.parse(request.query))));
  app.post('/api/v1/admin/finance/merchants/:merchant_id/adjustments', async (request, reply) => {
    const principal = await authenticate(request);
    const input = merchantAdjustmentSchema.parse(request.body);
    const merchantId = id(request.params, 'merchant_id');
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path: '/admin/finance/merchants/' + merchantId + '/adjustments', key: key(request), payload: input }, async () => ({
      status: 201, body: envelope(request, await service.adjustMerchantBalance(principal, merchantId, input, request.id)),
    }));
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body);
  });
  app.post('/api/v1/admin/finance/merchant-settlement', async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'settlements.adjust', true);
    const input = merchantSettlementRunSchema.parse(request.body ?? {});
    return envelope(request, await runWeeklyMerchantSettlement(db, { weekStartDate: input.week_start, trigger: 'MANUAL', runBy: actor.user.id, requestId: request.id }));
  });
}
