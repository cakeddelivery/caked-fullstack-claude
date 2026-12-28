import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { withIdempotency } from '../../shared/idempotency.js';
import { safeHash } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { boncenganSchema, adminOrderListQuery, adminOrderSchema, feePayerChangeSchema, paymentChangeSchema, pickupPlaceSchema, placeChangeSchema, outletApprovalSchema, outletSetSchema, completedCorrectionSchema, correctionReviewSchema, rainCheckSchema, rainPhotoCheckSchema, rainRequestSchema, rainReviewSchema, rainSetSchema, routePlanSchema, shippingCheckSchema, adminQuoteSchema, adminRainLookupSchema, assignDriverSchema, cancelSchema, correctionSchema, marketplaceCartOrderSchema, marketplaceCartQuoteSchema, marketplaceDriversSchema, marketplaceOrderSchema, marketplaceQuoteSchema, notaReadSchema, orderListQuery, orderSchema, pickupDetailsSchema, progressSchema, quoteSchema, regionCheckSchema, serviceOrderSchema, serviceQuoteSchema } from './contracts.js';
import { createOrderService, type OrderService } from './service.js';
import { createDispatchService, registerDispatchRoutes } from './dispatch.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

/** Public price and driver lookups: counted per address (the Bearer header is not checked on these), audit 15 Nov, S6. */
const publicQuoteLimit = { config: { rateLimit: { max: 60, timeWindow: '1 minute', keyGenerator: (request: FastifyRequest) => request.ip } } };
export function registerOrderRoutes(app: FastifyInstance, db: Database, storage: FileStorage, config: Config, authenticate: Authenticate, sources: Parameters<typeof createOrderService>[3]): OrderService {
  const service = createOrderService(db, storage, config, sources);
  const dispatch = createDispatchService(db, service.assignFromOffer);
  registerDispatchRoutes(app, db, dispatch, authenticate);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });
  const id = (params: unknown, name = 'order_id'): string => z.object({ [name]: z.string().uuid() }).parse(params)[name]!;
  const key = (request: FastifyRequest): string | undefined => (typeof request.headers['idempotency-key'] === 'string' ? request.headers['idempotency-key'] : undefined);
  const idempotent = async (request: FastifyRequest, reply: FastifyReply, principal: Principal, path: string, payload: unknown, status: number, required: boolean, work: () => Promise<unknown>) => {
    const result = await withIdempotency(db, { actorKey: principal.userId ?? principal.sessionId, path, key: key(request), payload: safeHash(JSON.stringify(payload)), required }, async () => ({ status, body: envelope(request, await work()) }));
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    return reply.code(result.status).send(result.body);
  };

  app.get('/api/v1/driver/order-form', async (request) => envelope(request, await service.formData(await authenticate(request))));
  app.get('/api/v1/driver/order-regions', async (request) => envelope(request, await service.regionOptions(await authenticate(request))));
  app.get('/api/v1/driver/customers/lookup', async (request) => {
    const principal = await authenticate(request);
    const { whatsapp } = z.object({ whatsapp: z.string().min(5).max(40) }).parse(request.query);
    return envelope(request, await service.lookupCustomer(principal, whatsapp));
  });
  app.get('/api/v1/driver/customers/search', async (request) => {
    const principal = await authenticate(request);
    const { q } = z.object({ q: z.string().max(40) }).parse(request.query);
    return envelope(request, await service.searchCustomers(principal, q));
  });
  app.post('/api/v1/driver/orders/quote', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.quote(principal, quoteSchema.parse(request.body)));
  });
  app.post('/api/v1/driver/orders', { bodyLimit: 2_000_000 }, async (request, reply) => {
    const principal = await authenticate(request);
    const input = orderSchema.parse(request.body);
    return idempotent(request, reply, principal, '/driver/orders', input, 201, true, () => service.create(principal, input, request.id));
  });
  app.get('/api/v1/driver/orders', async (request) => {
    const principal = await authenticate(request);
    return paged(request, await service.list(principal, orderListQuery.parse(request.query)));
  });
  app.get('/api/v1/driver/orders/:order_id', async (request) => envelope(request, await service.detail(await authenticate(request), id(request.params))));
  app.post('/api/v1/driver/orders/:order_id/payment', { bodyLimit: 1_200_000 }, async (request) => {
    const principal = await authenticate(request);
    const orderId = id(request.params);
    return envelope(request, await service.changePayment(principal, orderId, paymentChangeSchema.parse(request.body), request.id));
  });
  app.post('/api/v1/driver/orders/:order_id/fee-payer', async (request) => {
    const principal = await authenticate(request);
    const orderId = id(request.params);
    return envelope(request, await service.changeDeliveryFeePayer(principal, orderId, feePayerChangeSchema.parse(request.body), request.id));
  });
  app.post('/api/v1/driver/orders/:order_id/pickup-details', { bodyLimit: 3_000_000 }, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.updatePickupDetails(principal, id(request.params), pickupDetailsSchema.parse(request.body), request.id));
  });
  // Cadangan AI foto nota: dibatasi per sesi karena jatah model gratis kecil.
  app.post('/api/v1/driver/orders/:order_id/nota-read', { bodyLimit: 1_200_000, config: { rateLimit: { max: 12, timeWindow: '10 minutes' } } }, async (request) => envelope(request, await service.readNota(await authenticate(request), id(request.params), notaReadSchema.parse(request.body).photo)));
  app.post('/api/v1/driver/orders/:order_id/pickup-address', async (request) => {
    const principal = await authenticate(request);
    const input = z.object({ address: z.string().trim().min(5).max(500), place_index: z.number().int().min(0).max(20).optional() }).strict().parse(request.body);
    return envelope(request, await service.updatePickupAddress(principal, id(request.params), input, request.id));
  });
  app.get('/api/v1/driver/boncengan/candidates', async (request) => {
    const principal = await authenticate(request);
    const { q } = z.object({ q: z.string().max(40).default('') }).parse(request.query);
    return envelope(request, await service.boncenganCandidates(principal, q));
  });
  app.post('/api/v1/driver/orders/:order_id/cash-handler', async (request) => {
    const principal = await authenticate(request);
    const input = z.object({ handler: z.enum(['DRIVER', 'ADMIN']), account_id: z.string().uuid().optional() }).strict().parse(request.body);
    return envelope(request, await service.setCashHandler(principal, id(request.params), input, request.id));
  });
  app.post('/api/v1/driver/orders/:order_id/boncengan', async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.setBoncengan(principal, id(request.params), boncenganSchema.parse(request.body), request.id));
  });
  app.post('/api/v1/driver/orders/:order_id/route-plan', async (request) => envelope(request, await service.driverRoutePlan(await authenticate(request), id(request.params), routePlanSchema.parse(request.body), request.id)));
  app.post('/api/v1/driver/orders/:order_id/places/change', { bodyLimit: 1_200_000 }, async (request) => envelope(request, await service.changePlace(await authenticate(request), id(request.params), placeChangeSchema.parse(request.body), request.id)));
  app.get('/api/v1/driver/orders/:order_id/outlet-contact', async (request) => envelope(request, await service.outletContact(await authenticate(request), id(request.params))));
  app.post('/api/v1/driver/orders/:order_id/outlet', { bodyLimit: 1_200_000 }, async (request) => envelope(request, await service.setOutlet(await authenticate(request), id(request.params), outletSetSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/orders/:order_id/outlet-approval', async (request) => envelope(request, await service.answerOutlet(await authenticate(request), id(request.params), outletApprovalSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/orders/:order_id/places/change', { bodyLimit: 1_200_000 }, async (request) => envelope(request, await service.adminChangePlace(await authenticate(request), id(request.params), placeChangeSchema.parse(request.body), request.id)));
  app.post('/api/v1/driver/orders/:order_id/pickups', { bodyLimit: 1_200_000 }, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.addPickupPlace(principal, id(request.params), pickupPlaceSchema.parse(request.body), request.id));
  });
  app.post('/api/v1/driver/orders/:order_id/progress', { bodyLimit: 1_200_000 }, async (request, reply) => {
    const principal = await authenticate(request);
    const orderId = id(request.params);
    const input = progressSchema.parse(request.body);
    // `queued` only says the step waited on the phone; the first (lost) attempt of the same step did not carry it, so it stays out of the fingerprint.
    const { queued, waited_seconds, ...fingerprint } = input;
    void queued;
    void waited_seconds;
    return idempotent(request, reply, principal, '/driver/orders/' + orderId + '/progress', fingerprint, 200, false, () => service.progress(principal, orderId, input, request.id));
  });
  // Validasi Region (Cak Ed, 30 Nov 2026): the driver checks on the spot that the place lies in the order's region, and may answer which region is right.
  app.post('/api/v1/driver/orders/:order_id/region-check', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.regionCheck(principal, id(request.params), regionCheckSchema.parse(request.body), request.id));
  });
  app.post('/api/v1/driver/orders/:order_id/cancel', async (request, reply) => {
    const principal = await authenticate(request);
    const orderId = id(request.params);
    const input = cancelSchema.parse(request.body);
    return idempotent(request, reply, principal, '/driver/orders/' + orderId + '/cancel', input, 200, false, () => service.cancel(principal, orderId, input, request.id));
  });
  app.post('/api/v1/driver/orders/:order_id/portal-link', async (request) => {
    z.object({}).strict().parse(request.body ?? {});
    return envelope(request, await service.rotatePortalLink(await authenticate(request), id(request.params), request.id));
  });

  app.get('/api/v1/customer/orders', async (request) => {
    const principal = await authenticate(request);
    return paged(request, await service.myOrders(principal, orderListQuery.parse(request.query)));
  });
  app.post('/api/v1/marketplace/quote', publicQuoteLimit, async (request) => envelope(request, await service.marketplaceQuote(marketplaceQuoteSchema.parse(request.body))));
  app.post('/api/v1/marketplace/cart-quote', publicQuoteLimit, async (request) => envelope(request, await service.marketplaceCartQuote(marketplaceCartQuoteSchema.parse(request.body))));
  app.post('/api/v1/customer/cart-orders', { bodyLimit: 1_200_000 }, async (request, reply) => {
    const principal = await authenticate(request);
    const input = marketplaceCartOrderSchema.parse(request.body);
    return idempotent(request, reply, principal, '/customer/cart-orders', input, 201, true, () => service.createMarketplaceCartOrder(principal, input, request.id));
  });
  app.post('/api/v1/marketplace/drivers', publicQuoteLimit, async (request) => envelope(request, await service.marketplaceDrivers(marketplaceDriversSchema.parse(request.body))));
  app.post('/api/v1/customer/orders', { bodyLimit: 1_200_000 }, async (request, reply) => {
    const principal = await authenticate(request);
    const input = marketplaceOrderSchema.parse(request.body);
    return idempotent(request, reply, principal, '/customer/orders', input, 201, true, () => service.createMarketplaceOrder(principal, input, request.id));
  });
  app.get('/api/v1/marketplace/service-regions', async (request) => envelope(request, await service.serviceRegions(z.object({ detail: z.enum(['0', '1']).optional() }).parse(request.query).detail === '1')));
  app.get('/api/v1/marketplace/order-units', async (request) => envelope(request, await service.orderUnits(z.object({ service: z.enum(['ED_FOOD', 'ED_SHOP']) }).parse(request.query).service)));
  app.get('/api/v1/marketplace/cash-options', async (request) => envelope(request, await service.cashOptions()));
  app.get('/api/v1/marketplace/random-options', async (request) => envelope(request, await service.randomOptions()));
  app.post('/api/v1/marketplace/service-quote', publicQuoteLimit, async (request) => envelope(request, await service.serviceQuote(serviceQuoteSchema.parse(request.body))));
  app.post('/api/v1/customer/service-orders', { bodyLimit: 1_200_000 }, async (request, reply) => {
    const principal = await authenticate(request);
    const input = serviceOrderSchema.parse(request.body);
    return idempotent(request, reply, principal, '/customer/service-orders', input, 201, true, () => service.createServiceOrder(principal, input, request.id));
  });
  app.post('/api/v1/customer/orders/:order_id/portal-link', async (request) => {
    z.object({}).strict().parse(request.body ?? {});
    return envelope(request, await service.myOrderPortalLink(await authenticate(request), id(request.params), request.id));
  });
  app.get('/api/v1/customer/order-cancel-reasons', async (request) => envelope(request, await service.myCancelReasons(await authenticate(request))));
  app.get('/api/v1/customer/orders/:order_id/cancel-preview', async (request) => envelope(request, await service.myCancelPreview(await authenticate(request), id(request.params))));
  app.post('/api/v1/customer/orders/:order_id/cancel', async (request, reply) => {
    const principal = await authenticate(request);
    const orderId = id(request.params);
    const input = cancelSchema.parse(request.body);
    return idempotent(request, reply, principal, '/customer/orders/' + orderId + '/cancel', input, 200, false, () => service.myCancel(principal, orderId, input, request.id));
  });

  app.get('/api/v1/admin/orders', async (request) => {
    const principal = await authenticate(request);
    return paged(request, await service.adminList(principal, adminOrderListQuery.parse(request.query)));
  });
  app.post('/api/v1/admin/orders/quote', async (request) => envelope(request, await service.adminQuote(await authenticate(request), adminQuoteSchema.parse(request.body))));
  app.post('/api/v1/admin/rain-lookup', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => envelope(request, await service.adminRainLookup(await authenticate(request), adminRainLookupSchema.parse(request.body))));
  app.post('/api/v1/admin/shipping-check', async (request) => envelope(request, await service.shippingCheck(await authenticate(request), shippingCheckSchema.parse(request.body))));
  app.post('/api/v1/admin/orders', { bodyLimit: 1_200_000 }, async (request, reply) => {
    const principal = await authenticate(request);
    const input = adminOrderSchema.parse(request.body);
    return idempotent(request, reply, principal, '/admin/orders', input, 201, true, () => service.createAdminOrder(principal, input, request.id));
  });
  app.get('/api/v1/admin/order-cancel-reasons', async (request) => envelope(request, await service.adminCancelReasons(await authenticate(request))));
  app.post('/api/v1/admin/orders/:order_id/cancel', async (request) => envelope(request, await service.adminCancel(await authenticate(request), id(request.params), cancelSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/orders/:order_id/cash-proof', { bodyLimit: 1_200_000 }, async (request) => {
    const principal = await authenticate(request);
    const input = z.object({ photo: z.string().min(20) }).strict().parse(request.body);
    return envelope(request, await service.uploadCashProof(principal, id(request.params), input, request.id));
  });
  app.post('/api/v1/admin/orders/:order_id/correct-completed', async (request) => envelope(request, await service.correctCompleted(await authenticate(request), id(request.params), completedCorrectionSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/orders/:order_id/correction-review', async (request) => envelope(request, await service.reviewCorrection(await authenticate(request), id(request.params), correctionReviewSchema.parse(request.body), request.id)));
  // The order page reads the rain by itself, at every visit and every ten minutes, so the budget covers a busy driver with several orders.
  app.post('/api/v1/driver/orders/:order_id/rain-check', { config: { rateLimit: { max: 60, timeWindow: '10 minutes' } } }, async (request) => envelope(request, await service.checkRain(await authenticate(request), id(request.params), rainCheckSchema.parse(request.body), request.id)));
  app.post('/api/v1/driver/orders/:order_id/rain-photo-check', { bodyLimit: 1_200_000, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (request) => envelope(request, await service.checkRainPhoto(await authenticate(request), id(request.params), rainPhotoCheckSchema.parse(request.body).photo)));
  app.get('/api/v1/admin/orders/:order_id/rain-evidence', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => envelope(request, await service.rainEvidence(await authenticate(request), id(request.params))));
  app.post('/api/v1/driver/orders/:order_id/rain-request', { bodyLimit: 1_200_000 }, async (request) => envelope(request, await service.requestRain(await authenticate(request), id(request.params), rainRequestSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/orders/:order_id/rain-set', async (request) => envelope(request, await service.adminSetRain(await authenticate(request), id(request.params), rainSetSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/orders/:order_id/rain-review', async (request) => envelope(request, await service.reviewRain(await authenticate(request), id(request.params), rainReviewSchema.parse(request.body), request.id)));
  app.post('/api/v1/driver/orders/:order_id/correction-confirm', async (request) => {
    z.object({}).strict().parse(request.body ?? {});
    return envelope(request, await service.confirmCorrection(await authenticate(request), id(request.params), request.id));
  });
  app.patch('/api/v1/admin/orders/:order_id', async (request) => envelope(request, await service.adminCorrect(await authenticate(request), id(request.params), correctionSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/orders/:order_id/assign-driver', async (request) => envelope(request, await service.adminAssignDriver(await authenticate(request), id(request.params), assignDriverSchema.parse(request.body).driver_id, request.id)));
  app.post('/api/v1/admin/orders/:order_id/route-plan', async (request) => envelope(request, await service.adminRoutePlan(await authenticate(request), id(request.params), routePlanSchema.parse(request.body), request.id)));
  app.get('/api/v1/admin/orders/:order_id', async (request) => envelope(request, await service.adminDetail(await authenticate(request), id(request.params))));

  return service;
}
