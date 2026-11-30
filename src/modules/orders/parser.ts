import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, isNull, sql, type AnyColumn } from 'drizzle-orm';
import { z } from 'zod';
import { OrderParserError, disabledParser, type OrderParser, type ParserTelemetry } from '../../adapters/order-parser.js';
import { ItemAssessorError, type ItemPhotoAssessor } from '../../adapters/item-photo-assessor.js';
import { cleanOutletName } from '../../web/ui/outlet-name.js';
import type { Database } from '../../db/client.js';
import type { OrderParserSettings } from '../settings/order-parser.js';
import { aiParserLogs, areas, customers, outlets, products, serviceTypes, setupCharges } from '../../db/schema.js';
import { detectOrderService, scopeRawParse } from '../../web/ui/order-service-schema.js';
import { AppError } from '../../shared/errors.js';
import { normalizeWhatsapp } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { requireOwnDriver } from '../drivers/access.js';
import { authorize } from '../rbac/policy.js';
import { regionKey } from '../master/region.js';
import { localOrderDraft } from '../../web/ui/order-draft-parser.js';
import { draftWhatsapp } from '../../web/ui/whatsapp.js';

/** Words of the chat (3+ letters) that catalogue names are matched against, so a big catalogue is trimmed to what the chat mentions instead of an arbitrary first slice. */
function chatWords(text: string): string[] {
  return [...new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3))].slice(0, 30);
}
/** How many chat words appear in a name; used to rank candidates, never to exclude them. */
const mentions = (column: AnyColumn, words: string[]) => (words.length
  ? sql`(${sql.join(words.map((word) => sql`(lower(${column}) like ${'%' + word + '%'})::int`), sql` + `)})`
  : sql`0`);

const parseSchema = z.object({ text: z.string().trim().min(10).max(4000) }).strict();

/**
 * Turns pasted customer chat into a proposal for the order form. The proposal is only ever a suggestion:
 * every id and name is checked against real master data here, and the driver still reviews and submits the form.
 */
export function createParserService(db: Database, parser: OrderParser) {
  return {
    status() { return { enabled: parser.enabled }; },

    async parse(principal: Principal, input: { text: string }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.create.own');
      return propose(actor.user.id, driver.areaId, input, requestId);
    },

    /** Admin variant (AC-OPS-009): same proposal, scoped to the single operating area like the manual order. It also lists
     * missing fields and assumptions so the admin sees what the AI did not know. Nothing is created here. */
    async parseForAdmin(principal: Principal, input: { text: string }, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'orders.correct');
      const [area] = await db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(areas.code).limit(1);
      if (!area) throw new AppError(422, 'AREA_NOT_READY', 'Belum ada area layanan yang aktif.');
      const proposal = await propose(actor.user.id, area.id, input, requestId);
      const missing_fields = [
        ...(proposal.service_code ? [] : ['Jenis layanan']), ...(proposal.customer_name ? [] : ['Nama pelanggan']), ...(proposal.customer_whatsapp ? [] : ['Nomor WhatsApp pelanggan']),
        ...(proposal.pickup.address ? [] : ['Alamat pembelian/jemput']), ...(proposal.destination.address ? [] : ['Alamat tujuan']), ...(proposal.destination.region_name ? [] : ['Region tujuan']),
      ];
      const assumptions = proposal.payment_method ? [] : ['Metode pembayaran tidak disebut; form memakai Tunai (COD).'];
      return { ...proposal, missing_fields, assumptions };
    },
  };

  async function propose(actorId: string, areaId: string, input: { text: string }, requestId: string) {
    {
      const started = Date.now();
      const execution = !parser.enabled ? 'disabled' : parser.model === 'rule-based' ? 'local' : 'provider';
      let telemetry: ParserTelemetry = { provider: parser.model === 'combo:ai-parser-form' ? 'kelontongai' : null, endpoint: parser.model === 'combo:ai-parser-form' ? 'https://api.kelontongai.id/v1/chat/completions' : null, requested_model: parser.model, response_model: null, underlying_model: null, disclosure: 'not_disclosed', usage: null };
      let providerCalled = false;
      const evaluation = (status: 'success' | 'error' | 'timeout') => ({ feature: 'order_parser', ...telemetry, execution, provider_called: providerCalled, status, latency_ms: Date.now() - started });
      if (!parser.enabled) {
        await db.insert(aiParserLogs).values({ actorId, requestId, model: parser.model, status: 'ERROR', errorCode: 'DISABLED', textLength: input.text.length, matches: { evaluation: evaluation('error') } });
        throw new AppError(503, 'AI_PARSER_DISABLED', 'AI Order Parser belum diaktifkan. Isi form secara manual.');
      }

      const words = chatWords(input.text);
      const services = await db.select({ code: serviceTypes.code, name: serviceTypes.name }).from(serviceTypes).where(and(eq(serviceTypes.status, 'ACTIVE'), isNull(serviceTypes.deletedAt))).orderBy(serviceTypes.sortOrder);
      const rates = await db.select({ name: setupCharges.regionName, key: setupCharges.regionKey }).from(setupCharges).where(and(eq(setupCharges.areaId, areaId), eq(setupCharges.status, 'ACTIVE'), isNull(setupCharges.deletedAt)));
      const regionByKey = new Map(rates.map((rate) => [rate.key, rate.name]));
      const outletRows = await db.select({ id: outlets.id, name: outlets.name, address: outlets.address }).from(outlets).where(and(eq(outlets.areaId, areaId), eq(outlets.status, 'ACTIVE'), isNull(outlets.deletedAt))).orderBy(desc(mentions(outlets.name, words)), desc(outlets.createdAt)).limit(150);
      const productRows = await db.select({ id: products.id, name: products.name, price: products.price }).from(products).where(and(eq(products.status, 'ACTIVE'), isNull(products.deletedAt))).orderBy(desc(mentions(products.name, words)), desc(products.createdAt)).limit(150);

      let raw;
      const classification = detectOrderService(input.text, services.map(service => service.code));
      try {
        providerCalled = execution === 'provider';
        raw = await parser.parse(input.text, { services, regions: [...regionByKey.values()], outlets: outletRows, products: productRows }, value => { telemetry = value; });
        const deterministicService = classification.conflict ? null : classification.code;
        raw = scopeRawParse(raw, deterministicService ?? raw.service_code ?? null);
        if (deterministicService) raw.service_code = deterministicService;
      } catch (error) {
        const code = error instanceof OrderParserError ? error.code : 'PROVIDER_ERROR';
        await db.insert(aiParserLogs).values({ actorId, requestId, model: parser.model, status: 'ERROR', errorCode: code, textLength: input.text.length, matches: { evaluation: evaluation(code === 'TIMEOUT' ? 'timeout' : 'error') } });
        throw new AppError(code === 'TIMEOUT' ? 504 : 502, 'AI_PARSER_FAILED', 'AI tidak dapat membaca chat ini saat ini. Isi form secara manual atau coba lagi.');
      }

      // Explicit name-only labels outrank provider guesses, including a name wrongly returned as an address.
      const explicit = localOrderDraft(input.text);
      if (explicit.pickup_outlet_name) {
        raw.pickup_outlet_name = explicit.pickup_outlet_name;
        const identified = outletRows.find(row => row.id === raw.pickup_outlet_id);
        if (identified && identified.name.toLowerCase() !== explicit.pickup_outlet_name.toLowerCase()) raw.pickup_outlet_id = null;
        if (raw.pickup_address?.trim().toLowerCase() === explicit.pickup_outlet_name.toLowerCase()) raw.pickup_address = null;
      }
      if (explicit.pickup_address) raw.pickup_address = explicit.pickup_address;
      const warnings: string[] = [];
      const service = services.find((item) => item.code === raw.service_code) ?? null;
      if (raw.service_code && !service) warnings.push('Layanan tidak dikenali, pilih manual.');
      const regionName = raw.destination_region ? regionByKey.get(regionKey(raw.destination_region)) ?? null : null;
      if (raw.destination_region && !regionName) warnings.push('Wilayah tujuan "' + raw.destination_region + '" belum ada di tarif ongkir, pilih manual.');
      const outlet = outletRows.find((item) => item.id === raw.pickup_outlet_id) ?? null;
      const items = (raw.items ?? []).flatMap((item) => (productRows.some((row) => row.id === item.product_id) ? [{ product_id: item.product_id, quantity: item.quantity }] : []));
      if ((raw.items ?? []).length !== items.length) warnings.push('Sebagian produk tidak ada di katalog dan diabaikan.');
      let whatsapp: string | null = null;
      if (raw.customer_whatsapp) {
        const normalized = draftWhatsapp(raw.customer_whatsapp);
        if (normalized) whatsapp = normalizeWhatsapp(normalized); else warnings.push('Nomor WhatsApp pelanggan tidak valid.');
      }
      const [known] = whatsapp ? await db.select({ name: customers.name }).from(customers).where(and(eq(customers.whatsappNumber, whatsapp), isNull(customers.deletedAt))) : [];
      const confidence = raw.confidence === undefined ? null : Math.round(raw.confidence * 100) / 100;

      await db.insert(aiParserLogs).values({
        actorId, requestId, model: parser.model, status: 'OK', serviceDetected: service?.code ?? null, confidence: confidence === null ? null : confidence.toFixed(2), textLength: input.text.length,
        matches: { region: Boolean(regionName), outlet: Boolean(outlet), items: items.length, customer: Boolean(known), evaluation: evaluation('success') },
      });

      return {
        service_code: service?.code ?? null, customer_name: raw.customer_name ?? known?.name ?? null, customer_whatsapp: whatsapp, customer_known: Boolean(known),
        recipient_name: service?.code === 'ED_SEND' ? raw.recipient_name ?? null : null,
        recipient_whatsapp: service?.code === 'ED_SEND' && raw.recipient_whatsapp && draftWhatsapp(raw.recipient_whatsapp) ? normalizeWhatsapp(draftWhatsapp(raw.recipient_whatsapp)!) : null,
        // The name written in the chat is the outlet name even when it is not in master data; the address stays separate (Owner, 6 Okt 2026).
        pickup: { outlet_id: outlet?.id ?? null, outlet_name: (raw.pickup_outlet_name ? cleanOutletName(raw.pickup_outlet_name).name : '') || outlet?.name || null, address: raw.pickup_address ?? outlet?.address ?? null },
        destination: { address: raw.destination_address ?? null, region_name: regionName },
        items, item_description: raw.item_description ?? null, payment_method: raw.payment_method ?? null, notes: raw.notes ?? null, confidence, warnings,
      };
    }
  }
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerParserRoutes(app: FastifyInstance, db: Database, parser: OrderParser, authenticate: Authenticate, settings?: OrderParserSettings) {
  const service = createParserService(db, parser);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/driver/order-parser', async (request) => {
    await authenticate(request);
    const experiment = await settings?.status();
    return envelope(request, { ...service.status(), two_stage: experiment?.two_stage ?? false, ai_ready: experiment?.ai_ready ?? false });
  });
  app.post('/api/v1/driver/orders/refine', { bodyLimit: 16_384, config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async request => {
    const principal = await authenticate(request);
    await requireOwnDriver(db, principal, 'orders.create.own');
    const input = parseSchema.parse(request.body);
    const provider = await settings?.provider();
    if (!provider) {
      try { await createParserService(db, disabledParser).parse(principal, input, request.id); }
      catch (error) {
        if (!(error instanceof AppError) || error.code !== 'AI_PARSER_DISABLED') throw error;
        throw new AppError(503, 'AI_SETUP_PENDING', 'Agent Cak Ed belum siap. Isi form secara manual.');
      }
    }
    const result = await createParserService(db, provider!).parse(principal, input, request.id);
    return envelope(request, { ...result, stage: 'ai', ai_ready: true });
  });
  app.post('/api/v1/driver/orders/parse', { bodyLimit: 16_384, config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.parse(principal, parseSchema.parse(request.body), request.id));
  });
  app.get('/api/v1/admin/order-parser', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'orders.correct');
    return envelope(request, service.status());
  });
  app.post('/api/v1/admin/orders/parse', { bodyLimit: 16_384, config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.parseForAdmin(principal, parseSchema.parse(request.body), request.id));
  });
}

/** Ed Send item photo: an advisory size class from Gemini, shown beside the driver's own measurement. Not stored. */
export function registerItemAssessRoutes(app: FastifyInstance, db: Database, assessor: ItemPhotoAssessor, authenticate: Authenticate) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/driver/item-check/assessor', async (request) => {
    await authenticate(request);
    return envelope(request, { enabled: assessor.enabled });
  });
  app.post('/api/v1/driver/item-check/assess', { bodyLimit: 1_200_000, config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    await requireOwnDriver(db, principal, 'orders.progress.own');
    const { photo } = z.object({ photo: z.string().min(64).max(700_000) }).strict().parse(request.body);
    if (!assessor.enabled) throw new AppError(503, 'ASSESSOR_UNAVAILABLE', 'Penilaian foto belum tersedia. Ukur barang secara manual.');
    try {
      return envelope(request, await assessor.assess(photo));
    } catch (error) {
      if (error instanceof ItemAssessorError) throw new AppError(503, 'ASSESSOR_UNAVAILABLE', 'Penilaian foto belum tersedia. Ukur barang secara manual.');
      throw error;
    }
  });
}
