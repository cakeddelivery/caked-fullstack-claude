import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { AppError } from '../../shared/errors.js';
import { authorize } from '../rbac/policy.js';
import type { Principal } from '../auth/service.js';
import { finishSchema, gameConfigSchema, monthSchema, SKINS } from './rules.js';
import { createGameService, currentMonth, loadGameConfig, type GameService } from './service.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
const idParam = z.object({ id: z.string().uuid() });
const reasonBody = z.object({ reason: z.string().trim().min(3).max(300) }).strict();

/** Customer game endpoints use the signed-in customer only (the id never comes from the request); admin endpoints need `game.manage`. */
export function registerGameRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate): GameService {
  const service = createGameService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const customerOf = async (request: FastifyRequest): Promise<string> => {
    const principal = await authenticate(request);
    if (!principal.customerId) throw new AppError(403, 'FORBIDDEN', 'Sesi pelanggan diperlukan.');
    return principal.customerId;
  };
  const month = (query: unknown): string => {
    const value = z.object({ month: monthSchema.optional() }).parse(query).month ?? currentMonth();
    if (value > currentMonth()) throw new AppError(422, 'MONTH_IN_FUTURE', 'Bulan itu belum berjalan.');
    return value;
  };
  const purchaseBody = z.object({ items: z.array(z.object({ kind: z.enum(['UPGRADE', 'SKIN']), key: z.string().min(1).max(30) }).strict()).min(1).max(12) }).strict();

  app.get('/api/v1/customer/game/state', async (request) => envelope(request, await service.state(await customerOf(request))));
  app.post('/api/v1/customer/game/runs', async (request) => envelope(request, await service.startRun(await customerOf(request))));
  app.post('/api/v1/customer/game/runs/:id/finish', async (request) => envelope(request, await service.finishRun(await customerOf(request), idParam.parse(request.params).id, finishSchema.parse(request.body), request.id)));
  app.get('/api/v1/customer/game/ranking', async (request) => envelope(request, await service.ranking(await customerOf(request), month(request.query))));
  app.post('/api/v1/customer/game/purchase', async (request) => envelope(request, await service.purchase(await customerOf(request), purchaseBody.parse(request.body).items, request.id)));
  app.post('/api/v1/customer/game/skin', async (request) => envelope(request, await service.selectSkin(await customerOf(request), z.object({ skin: z.enum(SKINS) }).strict().parse(request.body).skin)));
  app.post('/api/v1/customer/game/prizes/claim', async (request) => envelope(request, await service.claimPrize(await customerOf(request), request.id)));
  app.get('/api/v1/customer/game/prizes', async (request) => envelope(request, await service.myPrizes(await customerOf(request))));

  app.get('/api/v1/admin/game/summary', async (request) => envelope(request, await service.adminSummary(await authenticate(request), month(request.query))));
  app.get('/api/v1/admin/game/prizes', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'game.manage');
    return envelope(request, await service.adminPrizes(month(request.query)));
  });
  app.get('/api/v1/admin/game/runs', async (request) => {
    const query = z.object({ month: monthSchema.optional(), flagged: z.enum(['true', 'false']).optional(), q: z.string().trim().max(80).optional(), limit: z.coerce.number().int().min(1).max(100).default(30), offset: z.coerce.number().int().min(0).default(0) }).parse(request.query);
    return envelope(request, await service.adminRuns(await authenticate(request), { month: query.month ?? currentMonth(), ...(query.flagged ? { flagged: query.flagged === 'true' } : {}), ...(query.q ? { q: query.q } : {}), limit: query.limit, offset: query.offset }));
  });
  app.post('/api/v1/admin/game/runs/:id/disqualify', async (request) => envelope(request, await service.setDisqualified(await authenticate(request), idParam.parse(request.params).id, true, reasonBody.parse(request.body).reason, request.id)));
  app.post('/api/v1/admin/game/runs/:id/restore', async (request) => envelope(request, await service.setDisqualified(await authenticate(request), idParam.parse(request.params).id, false, reasonBody.parse(request.body).reason, request.id)));
  app.get('/api/v1/admin/game/config', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'game.manage');
    return envelope(request, await loadGameConfig(db));
  });
  app.put('/api/v1/admin/game/config', async (request) => envelope(request, await service.saveConfig(await authenticate(request), gameConfigSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/game/prizes/:id/cancel', async (request) => envelope(request, await service.cancelPrize(await authenticate(request), idParam.parse(request.params).id, reasonBody.parse(request.body).reason, request.id)));
  return service;
}

