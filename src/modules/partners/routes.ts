import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database } from '../../db/client.js';
import type { Principal } from '../auth/service.js';
import { createPartnerService, type SendQuote } from './service.js';
import { verificationPage } from './verification-page.js';

const uuid = z.string().uuid();
const partnerSchema = z.object({
  code: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9]+$/), name: z.string().trim().min(2).max(120), kind: z.enum(['PER_TUJUAN', 'KUNJUNGAN']),
  invoice_prefix: z.string().trim().min(2).max(12).regex(/^[A-Za-z0-9]+$/), allow_parking: z.boolean(), allow_waiting: z.boolean(), status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
}).strict();
const fee = z.number().int().min(0).max(10_000_000).refine((value) => value % 1000 === 0, 'Nominal kelipatan Rp1.000.');
const serviceSchema = z.object({
  name: z.string().trim().min(2).max(160), patient_fee: fee, driver_fee: fee, out_of_hours_charge: fee, stops: z.array(z.string().trim().min(1).max(60)).max(12).nullable().default(null),
  stop_mode: z.enum(['ARRIVAL', 'ADA_KOSONG']).default('ARRIVAL'), tariff_type: z.enum(['LAMKOT', 'NO_LAMKOT']).nullable().default(null), commission_percent: z.number().min(0).max(100).default(10), commission_free_monthly: z.number().int().min(0).max(1000).default(0),
  once_per_day: z.boolean().default(false), status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
}).strict();
const driversSchema = z.object({ drivers: z.array(z.object({ driver_id: uuid, is_coordinator: z.boolean().default(false) }).strict()).max(100) }).strict();
const rangeQuery = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
const adminOrderSchema = z.object({ action: z.enum(['CANCEL', 'CORRECT']), note: z.string().trim().max(300).optional(), started_at: z.string().datetime().optional(), parking_amount: z.number().int().min(0).max(50_000).optional(), waiting_minutes: z.number().int().min(0).max(1440).optional() }).strict();
const createSchema = z.object({ partner_id: uuid, service_id: uuid }).strict();
const text = (max: number, min = 2) => z.string().trim().min(min).max(max);
const sendSchema = z.object({ address: text(500, 3), region: text(120), item_description: text(500) }).strict();
const partnerSendSchema = z.object({ partner_id: uuid, send: sendSchema }).strict();
const sendPriceSchema = z.object({ partner_id: uuid, send: sendSchema.pick({ region: true }).strict() }).strict();
const issueSchema = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), invoice_number: z.string().trim().max(60).default('') }).strict()
  .refine((value) => value.from <= value.to && (Date.parse(value.to) - Date.parse(value.from)) / 86_400_000 <= 92, { message: 'Rentang klaim maksimal 3 bulan.', path: ['to'] });
const codeParams = z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{22}$/) });
const commissionSchema = z.object({ commission_percent: z.number().min(0).max(100).multipleOf(0.01).nullable() }).strict();
const rewardSchema = z.object({ reward_percent: z.number().gt(0).max(100).multipleOf(0.01).nullable(), reward_min_orders: z.number().int().min(1).max(100), penalty_free: z.boolean() }).strict();
const claimQuery = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict()
  .refine((value) => value.from <= value.to, { message: 'Tanggal awal harus sebelum atau sama dengan tanggal akhir.', path: ['to'] })
  .refine((value) => (Date.parse(value.to) - Date.parse(value.from)) / 86_400_000 <= 92, { message: 'Rentang klaim maksimal 3 bulan.', path: ['to'] });
const stopSchema = z.object({
  result: z.enum(['ADA', 'KOSONG']).optional(), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), accuracy_m: z.number().int().min(0).max(100_000).optional(),
  photo: z.string().min(64).max(700_000).optional(), parking_amount: z.number().int().min(0).max(50_000).optional(), note: z.string().trim().max(300).optional(),
}).strict();

export function registerPartnerRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: (request: FastifyRequest) => Promise<Principal>, sendQuote: SendQuote) {
  const service = createPartnerService(db, storage, sendQuote);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const param = (params: unknown, name: string): string => z.object({ [name]: uuid }).parse(params)[name]!;

  app.get('/api/v1/admin/partners/menu', async (request) => envelope(request, await service.menu(await authenticate(request))));
  app.get('/api/v1/admin/partners', async (request) => envelope(request, await service.master(await authenticate(request))));
  app.post('/api/v1/admin/partners', async (request) => envelope(request, await service.savePartner(await authenticate(request), null, partnerSchema.parse(request.body), request.id)));
  app.patch('/api/v1/admin/partners/:partner_id', async (request) => envelope(request, await service.savePartner(await authenticate(request), param(request.params, 'partner_id'), partnerSchema.parse(request.body), request.id)));
  app.delete('/api/v1/admin/partners/:partner_id', async (request) => envelope(request, await service.deletePartner(await authenticate(request), param(request.params, 'partner_id'), request.id)));
  app.post('/api/v1/admin/partners/:partner_id/services', async (request) => envelope(request, await service.saveService(await authenticate(request), param(request.params, 'partner_id'), null, serviceSchema.parse(request.body), request.id)));
  app.patch('/api/v1/admin/partners/:partner_id/services/:service_id', async (request) => envelope(request, await service.saveService(await authenticate(request), param(request.params, 'partner_id'), param(request.params, 'service_id'), serviceSchema.parse(request.body), request.id)));
  app.delete('/api/v1/admin/partners/:partner_id/services/:service_id', async (request) => envelope(request, await service.deleteService(await authenticate(request), param(request.params, 'partner_id'), param(request.params, 'service_id'), request.id)));
  app.put('/api/v1/admin/partners/:partner_id/drivers', async (request) => envelope(request, await service.setDrivers(await authenticate(request), param(request.params, 'partner_id'), driversSchema.parse(request.body).drivers, request.id)));
  app.put('/api/v1/admin/partners/:partner_id/commission', async (request) => envelope(request, await service.setCommission(await authenticate(request), param(request.params, 'partner_id'), commissionSchema.parse(request.body).commission_percent, request.id)));
  app.put('/api/v1/admin/partners/:partner_id/reward', async (request) => envelope(request, await service.setReward(await authenticate(request), param(request.params, 'partner_id'), rewardSchema.parse(request.body), request.id)));
  app.get('/api/v1/admin/partners/:partner_id/claim', async (request) => envelope(request, await service.claim(await authenticate(request), param(request.params, 'partner_id'), claimQuery.parse(request.query))));
  app.post('/api/v1/admin/partners/:partner_id/claim/issue', async (request) => envelope(request, await service.issueClaim(await authenticate(request), param(request.params, 'partner_id'), issueSchema.parse(request.body), request.id)));
  app.get('/verifikasi/klaim/:code', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    const parsed = codeParams.safeParse(request.params);
    const found = parsed.success ? await service.verifySignature(parsed.data.code) : null;
    return reply.code(found ? 200 : 404).type('text/html; charset=utf-8').header('cache-control', 'no-store').header('x-robots-tag', 'noindex').send(verificationPage(found));
  });
  app.post('/api/v1/driver/partner-send/quote', async (request) => { const body = sendPriceSchema.parse(request.body); return envelope(request, await service.quoteSend(await authenticate(request), body.partner_id, body.send)); });
  app.post('/api/v1/driver/partner-send', async (request) => { const body = partnerSendSchema.parse(request.body); return envelope(request, await service.createSendOrder(await authenticate(request), body.partner_id, body.send, request.id)); });
  app.get('/api/v1/admin/partners/:partner_id/orders', async (request) => envelope(request, await service.orders(await authenticate(request), param(request.params, 'partner_id'), rangeQuery.parse(request.query))));
  app.patch('/api/v1/admin/partner-orders/:order_id', async (request) => envelope(request, await service.adminUpdateOrder(await authenticate(request), param(request.params, 'order_id'), adminOrderSchema.parse(request.body), request.id)));

  app.get('/api/v1/driver/partner-form', async (request) => envelope(request, await service.driverForm(await authenticate(request))));
  app.get('/api/v1/driver/partner-orders', async (request) => envelope(request, await service.driverOrders(await authenticate(request))));
  app.post('/api/v1/driver/partner-orders', async (request) => envelope(request, await service.createOrder(await authenticate(request), createSchema.parse(request.body), request.id)));
  app.post('/api/v1/driver/partner-orders/:order_id/parking', async (request) => envelope(request, await service.setParking(await authenticate(request), param(request.params, 'order_id'), z.object({ parking_amount: z.number().int().min(0).max(50_000) }).parse(request.body).parking_amount, request.id)));
  app.post('/api/v1/driver/partner-orders/:order_id/stops', { bodyLimit: 1_200_000 }, async (request) => envelope(request, await service.reportStop(await authenticate(request), param(request.params, 'order_id'), stopSchema.parse(request.body), request.id)));
  return service;
}
