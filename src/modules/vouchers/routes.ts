import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { AppError } from '../../shared/errors.js';
import type { Principal } from '../auth/service.js';

import { createBatchSchema, createVoucherService, type VoucherService } from './service.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;
const idParam = z.object({ id: z.string().uuid() });
const codeParam = z.object({ code: z.string().trim().min(4).max(20) });
const claimBody = z.object({ code: z.string().trim().min(4).max(20) }).strict();
const decideBody = z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: z.string().trim().max(300).optional() }).strict();
const switchBody = z.object({ enabled: z.boolean() }).strict();
// A guessed code must cost many requests: tight limit on everything that takes a code.
const codeLimit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

/** Voucher Potongan Ongkir: admin endpoints need `vouchers.manage` (approval `vouchers.approve`); customers save a code into their own account only. */
export function registerVoucherRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate): VoucherService {
  const service = createVoucherService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });

  app.get('/api/v1/public/vouchers/:code', codeLimit, async (request) => envelope(request, await service.preview(codeParam.parse(request.params).code)));
  app.post('/api/v1/customer/vouchers/claim', codeLimit, async (request) => envelope(request, await service.claim(await authenticate(request), claimBody.parse(request.body).code, request.id)));
  app.get('/api/v1/customer/vouchers', async (request) => {
    const principal = await authenticate(request);
    if (!principal.customerId) throw new AppError(403, 'FORBIDDEN', 'Sesi pelanggan diperlukan.');
    return envelope(request, await service.myVouchers(principal.customerId));
  });

  app.get('/api/v1/admin/vouchers/batches', async (request) => envelope(request, await service.listBatches(await authenticate(request))));
  app.post('/api/v1/admin/vouchers/batches', async (request) => envelope(request, await service.createBatch(await authenticate(request), createBatchSchema.parse(request.body), request.id)));
  app.get('/api/v1/admin/vouchers/batches/:id/codes', async (request) => envelope(request, await service.listCodes(await authenticate(request), idParam.parse(request.params).id)));
  app.post('/api/v1/admin/vouchers/batches/:id/decision', async (request) => { const body = decideBody.parse(request.body); return envelope(request, await service.decideBatch(await authenticate(request), idParam.parse(request.params).id, body.decision, body.note ?? null, request.id)); });
  app.post('/api/v1/admin/vouchers/batches/:id/enabled', async (request) => envelope(request, await service.setBatchEnabled(await authenticate(request), idParam.parse(request.params).id, switchBody.parse(request.body).enabled, request.id)));
  return service;
}
