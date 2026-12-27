import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { withIdempotency } from '../../shared/idempotency.js';
import type { Principal } from '../auth/service.js';
import {
  areaCreateSchema, areaUpdateSchema, chargeUpdateSchema, commissionSetSchema, geofenceSchema, itemSizeTierCreateSchema, itemSizeTierUpdateSchema, merchantFeeSetSchema, operatingHoursSchema, quantityTierCreateSchema, quantityTierUpdateSchema, serviceUpdateSchema, setupChargeCreateSchema,
  setupChargeListQuery, setupChargeUpdateSchema, unitCreateSchema, unitUpdateSchema,
} from './contracts.js';
import { createMasterService } from './service.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerMasterRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const service = createMasterService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const id = (params: unknown, name: string): string => z.object({ [name]: z.string().uuid() }).parse(params)[name]!;
  const key = (request: FastifyRequest): string | undefined => (typeof request.headers['idempotency-key'] === 'string' ? request.headers['idempotency-key'] : undefined);
  const idempotent = async (request: FastifyRequest, reply: FastifyReply, principal: Principal, path: string, payload: unknown, status: number, work: () => Promise<unknown>) => {
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path, key: key(request), payload }, async () => ({ status, body: envelope(request, await work()) }));
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body);
  };

  app.get('/api/v1/admin/areas', async (request) => envelope(request, await service.listAreas(await authenticate(request))));
  app.post('/api/v1/admin/areas', async (request, reply) => {
    const principal = await authenticate(request);
    const input = areaCreateSchema.parse(request.body);
    return idempotent(request, reply, principal, '/admin/areas', input, 201, () => service.createArea(principal, input, request.id));
  });
  app.patch('/api/v1/admin/areas/:area_id', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.updateArea(principal, id(request.params, 'area_id'), areaUpdateSchema.parse(request.body), request.id));
  });
  app.get('/api/v1/admin/areas/:area_id/settings', async (request) => envelope(request, await service.getAreaSettings(await authenticate(request), id(request.params, 'area_id'))));
  app.put('/api/v1/admin/areas/:area_id/operating-hours', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.setOperatingHours(principal, id(request.params, 'area_id'), operatingHoursSchema.parse(request.body), request.id));
  });
  app.put('/api/v1/admin/areas/:area_id/geofence', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.setGeofence(principal, id(request.params, 'area_id'), geofenceSchema.parse(request.body), request.id));
  });

  app.get('/api/v1/admin/service-types', async (request) => envelope(request, await service.listServices(await authenticate(request))));
  app.patch('/api/v1/admin/service-types/:service_id', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.updateService(principal, id(request.params, 'service_id'), serviceUpdateSchema.parse(request.body), request.id));
  });
  app.get('/api/v1/admin/service-types/:service_id/commission', async (request) => envelope(request, await service.commissionHistory(await authenticate(request), id(request.params, 'service_id'))));
  app.put('/api/v1/admin/service-types/:service_id/commission', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.setCommission(principal, id(request.params, 'service_id'), commissionSetSchema.parse(request.body).percent, request.id));
  });

  app.get('/api/v1/admin/merchant-fee', async (request) => envelope(request, await service.merchantFeeHistory(await authenticate(request))));
  app.put('/api/v1/admin/merchant-fee', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.setMerchantFee(principal, merchantFeeSetSchema.parse(request.body).amount, request.id));
  });

  app.get('/api/v1/admin/setup-charges', async (request) => {
    const principal = await authenticate(request);
    const result = await service.listSetupCharges(principal, setupChargeListQuery.parse(request.query));
    return { data: result.data, meta: { request_id: request.id, page: result.page } };
  });
  app.post('/api/v1/admin/setup-charges', async (request, reply) => {
    const principal = await authenticate(request);
    const input = setupChargeCreateSchema.parse(request.body);
    return idempotent(request, reply, principal, '/admin/setup-charges', input, 201, () => service.createSetupCharge(principal, input, request.id));
  });
  app.patch('/api/v1/admin/setup-charges/:charge_id', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.updateSetupCharge(principal, id(request.params, 'charge_id'), setupChargeUpdateSchema.parse(request.body), request.id));
  });

  app.get('/api/v1/admin/additional-charges', async (request) => envelope(request, await service.listCharges(await authenticate(request))));
  app.patch('/api/v1/admin/additional-charges/:code', async (request) => {
    const principal = await authenticate(request);
    const { code } = z.object({ code: z.enum(['ORDER', 'EXTRA_STOP', 'WAITING', 'NIGHT', 'RAIN', 'OUT_OF_OPERATION', 'ROUND_TRIP', 'PARKING', 'SPECIAL_FEE', 'CASH_ADMIN']) }).parse(request.params);
    return envelope(request, await service.updateCharge(principal, code, chargeUpdateSchema.parse(request.body), request.id));
  });

  app.get('/api/v1/admin/master/units', async (request) => envelope(request, await service.listUnits(await authenticate(request))));
  app.post('/api/v1/admin/master/units', async (request, reply) => {
    const principal = await authenticate(request);
    const input = unitCreateSchema.parse(request.body);
    return idempotent(request, reply, principal, '/admin/master/units', input, 201, () => service.createUnit(principal, input, request.id));
  });
  app.patch('/api/v1/admin/master/units/:unit_id', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.updateUnit(principal, id(request.params, 'unit_id'), unitUpdateSchema.parse(request.body), request.id));
  });

  app.get('/api/v1/admin/master/quantity-tiers', async (request) => envelope(request, await service.listQuantityTiers(await authenticate(request))));
  app.post('/api/v1/admin/master/quantity-tiers', async (request, reply) => {
    const principal = await authenticate(request);
    const input = quantityTierCreateSchema.parse(request.body);
    return idempotent(request, reply, principal, '/admin/master/quantity-tiers', input, 201, () => service.createQuantityTier(principal, input, request.id));
  });
  app.patch('/api/v1/admin/master/quantity-tiers/:tier_id', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.updateQuantityTier(principal, id(request.params, 'tier_id'), quantityTierUpdateSchema.parse(request.body), request.id));
  });

  app.get('/api/v1/admin/master/item-size-tiers', async (request) => envelope(request, await service.listItemSizeTiers(await authenticate(request))));
  app.post('/api/v1/admin/master/item-size-tiers', async (request, reply) => {
    const principal = await authenticate(request);
    const input = itemSizeTierCreateSchema.parse(request.body);
    return idempotent(request, reply, principal, '/admin/master/item-size-tiers', input, 201, () => service.createItemSizeTier(principal, input, request.id));
  });
  app.patch('/api/v1/admin/master/item-size-tiers/:tier_id', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.updateItemSizeTier(principal, id(request.params, 'tier_id'), itemSizeTierUpdateSchema.parse(request.body), request.id));
  });

  return service;
}
