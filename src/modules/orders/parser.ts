import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, isNull, sql, type AnyColumn } from 'drizzle-orm';
import { z } from 'zod';
import { OrderParserError, disabledParser, type OrderParser, type ParserContext, type ParserTelemetry, type RawParse } from '../../adapters/order-parser.js';
import { rawFromReading } from '../../adapters/rule-order-parser.js';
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
import { CHAT_FIELD_LABELS } from '../../shared/order-chat/field-labels.js';
import { ONLY_REGION, readChat, type ChatCheck, type ChatService } from '../../shared/order-chat/read.js';
import { regionIndex } from '../../shared/order-chat/regions.js';
import { CHAT_SERVICES } from '../../shared/order-chat/service.js';
import { maskPhones, mergeReading, needsAssistant, trimContext, type LocalResult } from './chat-assist.js';
import { pastRegions } from './region-history.js';

/** Words of the chat (3+ letters) that catalogue names are matched against, so a big catalogue is trimmed to what the chat mentions instead of an arbitrary first slice. */
function chatWords(text: string): string[] {
  return [...new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3))].slice(0, 30);
}
/** How many chat words appear in a name; used to rank candidates, never to exclude them. */
const mentions = (column: AnyColumn, words: string[]) => (words.length
  ? sql`(${sql.join(words.map((word) => sql`(lower(${column}) like ${'%' + word + '%'})::int`), sql` + `)})`
  : sql`0`);

const parseSchema = z.object({ text: z.string().trim().min(10).max(4000) }).strict();
/** Admin dan driver boleh menetapkan layanannya lalu membaca ulang chat yang sama. */
const adminParseSchema = parseSchema.extend({ service_code: z.enum(CHAT_SERVICES).optional() }).strict();

/** LOCAL: tanpa AI. LOCAL_AI: AI melengkapi yang kosong. LOCAL_AI_FAILED: AI gagal, hasil lokal tetap dipakai. AI: hanya dibaca AI. */
type ReadBy = 'LOCAL' | 'LOCAL_AI' | 'LOCAL_AI_FAILED' | 'AI';
type MasterData = Awaited<ReturnType<typeof loadMasterData>>;
type Outcome = { raw: RawParse; checks: ChatCheck[]; unread: string[]; regions: { chat: readonly string[]; ai: string | null }; readBy: ReadBy; model: string; errorCode: string | null; evaluation: Record<string, unknown> };

/** Daftar region jarang berubah: larik yang sama dipakai lagi supaya indeks pencariannya tidak dibuat ulang di setiap permintaan. */
let regionNames: { signature: string; names: string[]; lamkot: string[] } | null = null;
function stableRegions(rates: readonly { name: string; tariff: string }[]): { names: string[]; lamkot: string[] } {
  const signature = rates.map((rate) => rate.name + '#' + rate.tariff).sort().join('|');
  if (regionNames?.signature !== signature) regionNames = { signature, names: rates.map((rate) => rate.name), lamkot: rates.filter((rate) => rate.tariff === 'LAMKOT').map((rate) => rate.name) };
  return regionNames;
}

async function loadMasterData(db: Database, areaId: string, text: string) {
  const words = chatWords(text);
  const services = await db.select({ code: serviceTypes.code, name: serviceTypes.name }).from(serviceTypes).where(and(eq(serviceTypes.status, 'ACTIVE'), isNull(serviceTypes.deletedAt))).orderBy(serviceTypes.sortOrder);
  const rates = await db.select({ name: setupCharges.regionName, key: setupCharges.regionKey, tariff: setupCharges.tariffType }).from(setupCharges).where(and(eq(setupCharges.areaId, areaId), eq(setupCharges.status, 'ACTIVE'), isNull(setupCharges.deletedAt)));
  const outletRows = await db.select({ id: outlets.id, name: outlets.name, address: outlets.address, region: outlets.regionName, family: outlets.serviceFamily }).from(outlets).where(and(eq(outlets.areaId, areaId), eq(outlets.status, 'ACTIVE'), isNull(outlets.deletedAt))).orderBy(desc(mentions(outlets.name, words)), desc(outlets.createdAt)).limit(150);
  const productRows = await db.select({ id: products.id, name: products.name, price: products.price }).from(products).where(and(eq(products.status, 'ACTIVE'), isNull(products.deletedAt))).orderBy(desc(mentions(products.name, words)), desc(products.createdAt)).limit(150);
  const { names, lamkot } = stableRegions(rates);
  const context: ParserContext = { services, regions: names, outlets: outletRows.map(({ id, name, address }) => ({ id, name, address })), products: productRows };
  return { context, services, outletRows, productRows, regionByKey: new Map(rates.map((rate) => [rate.key, rate.name])), index: regionIndex(names, lamkot) };
}

const telemetryOf = (parser: OrderParser): ParserTelemetry => ({ provider: parser.model === 'combo:ai-parser-form' ? 'kelontongai' : null, endpoint: parser.model === 'combo:ai-parser-form' ? 'https://api.kelontongai.id/v1/chat/completions' : null, requested_model: parser.model, response_model: null, underlying_model: null, disclosure: 'not_disclosed', usage: null });
const isRules = (parser: OrderParser): boolean => parser.model === 'rule-based';

/**
 * Turns pasted customer chat into a proposal for the order form. The proposal is only ever a suggestion:
 * every id and name is checked against real master data here, and a person still reviews and submits the form.
 *
 * Order Manual (dan parser aturan di mana pun) membaca chat dengan pembaca lokal lebih dulu; `assistant` hanya melengkapi yang kosong, dan kegagalannya
 * tidak pernah menghalangi admin. Parser AI yang dipanggil langsung oleh rute driver tetap melaporkan kegagalannya sebagai kesalahan.
 */
export function createParserService(db: Database, parser: OrderParser, assistant: () => Promise<OrderParser | null> = async () => null) {
  return {
    status() { return { enabled: parser.enabled }; },

    async parse(principal: Principal, input: { text: string; service_code?: ChatService | undefined }, requestId: string) {
      const { actor, driver } = await requireOwnDriver(db, principal, 'orders.create.own');
      return propose(actor.user.id, driver.areaId, input, requestId, isRules(parser));
    },

    /** Admin variant (AC-OPS-009): same proposal, scoped to the single operating area like the manual order. It also lists
     * missing fields and assumptions so the admin sees what the reader did not know. Nothing is created here. */
    async parseForAdmin(principal: Principal, input: z.infer<typeof adminParseSchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'orders.correct');
      const [area] = await db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(areas.code).limit(1);
      if (!area) throw new AppError(422, 'AREA_NOT_READY', 'Belum ada area layanan yang aktif.');
      const proposal = await propose(actor.user.id, area.id, input, requestId, true);
      const missing_fields = [
        ...(proposal.service_code ? [] : ['Jenis layanan']), ...(proposal.customer_name ? [] : ['Nama pelanggan']), ...(proposal.customer_whatsapp ? [] : ['Nomor WhatsApp pelanggan']),
        ...(proposal.pickup.address || proposal.pickup.outlet_name || proposal.service_code === 'ED_RANDOM' ? [] : ['Alamat pembelian/jemput']), ...(proposal.destination.address && !proposal.checks.some((check) => check.reason === ONLY_REGION) ? [] : ['Alamat tujuan']), ...(proposal.destination.region_name ? [] : ['Region tujuan']),
      ];
      const assumptions = proposal.payment_method ? [] : ['Metode pembayaran tidak disebut; form memakai Tunai (COD).'];
      return { ...proposal, missing_fields, assumptions };
    },
  };

  async function propose(actorId: string, areaId: string, input: { text: string; service_code?: ChatService | undefined }, requestId: string, assisted: boolean) {
    const started = Date.now();
    if (!parser.enabled) {
      const evaluation = { feature: 'order_parser', ...telemetryOf(parser), execution: 'disabled', provider_called: false, status: 'error', latency_ms: Date.now() - started };
      await db.insert(aiParserLogs).values({ actorId, requestId, model: parser.model, status: 'ERROR', errorCode: 'DISABLED', textLength: input.text.length, matches: { evaluation } });
      throw new AppError(503, 'AI_PARSER_DISABLED', 'AI Order Parser belum diaktifkan. Isi form secara manual.');
    }
    const master = await loadMasterData(db, areaId, input.text);
    const outcome = assisted ? await readAssisted(input, master, started) : await readStrict(input.text, master, started, actorId, requestId);
    return verify(outcome, master, areaId, input.text.length, actorId, requestId);
  }

  /** Pembaca lokal lebih dulu, AI hanya untuk yang masih kosong atau bertentangan. Tidak pernah gagal karena AI. */
  async function readAssisted(input: { text: string; service_code?: ChatService | undefined }, master: MasterData, started: number): Promise<Outcome> {
    const { context, index, services } = master;
    const available = services.map((service) => service.code);
    const read = (service?: ChatService): LocalResult => { const reading = readChat(input.text, { regions: index, available, ...(service ? { service } : {}) }); return { raw: rawFromReading(reading, context), reading }; };
    let local = read(input.service_code);
    // Format yang sama dipakai Ed Food dan Ed Shop; tempat yang terdaftar menjawab yang mana.
    if (!local.reading.service.code && !local.reading.service.conflict) {
      const known = findOutlet(local.raw.pickup_outlet_name, master);
      const code = known?.family === 'FOOD' ? 'ED_FOOD' : known?.family === 'SHOP' ? 'ED_SHOP' : null;
      if (code && available.includes(code)) local = read(code);
    }
    const helper = needsAssistant(local.reading) ? await assistant() : null;
    const evaluation = (status: 'success' | 'error' | 'timeout', telemetry: ParserTelemetry, called: boolean) => ({ feature: 'order_parser', ...telemetry, execution: called ? 'provider' : 'local', provider_called: called, status, latency_ms: Date.now() - started });
    const alone = { raw: local.raw, checks: local.reading.checks, unread: local.reading.unread, regions: { chat: local.reading.destination.region.candidates, ai: null } };
    if (!helper?.enabled || isRules(helper)) return { ...alone, readBy: 'LOCAL', model: 'rule-based', errorCode: null, evaluation: evaluation('success', { ...telemetryOf(parser), provider: null, endpoint: null, requested_model: 'rule-based' }, false) };

    let telemetry = telemetryOf(helper);
    try {
      const masked = maskPhones(input.text);
      const sent = { ...trimContext(context, input.text), ...(local.reading.service.code ? { service: local.reading.service.code } : {}) };
      const answer = masked.restore(await helper.parse(masked.text, sent, (value) => { telemetry = value; }));
      const suggested = CHAT_SERVICES.find((code) => code === answer.service_code && available.includes(code));
      const byAi = !local.reading.service.code && !local.reading.service.conflict && suggested !== undefined;
      if (byAi) local = read(suggested);
      const merged = mergeReading(local, answer, input.text);
      if (byAi) merged.checks.unshift({ field: 'service', reason: 'Dipilih oleh AI. Cocokkan dengan chat.' });
      return { raw: merged.raw, checks: merged.checks, unread: merged.unread, regions: { chat: local.reading.destination.region.candidates, ai: answer.destination_region ?? null }, readBy: 'LOCAL_AI', model: helper.model, errorCode: null, evaluation: evaluation('success', telemetry, true) };
    } catch (error) {
      const code = error instanceof OrderParserError ? error.code : 'PROVIDER_ERROR';
      return { ...alone, readBy: 'LOCAL_AI_FAILED', model: helper.model, errorCode: code, evaluation: evaluation(code === 'TIMEOUT' ? 'timeout' : 'error', telemetry, true) };
    }
  }

  /** Rute AI driver: hasil atau kesalahan penyedia dilaporkan apa adanya, tanpa cadangan diam-diam. */
  async function readStrict(text: string, master: MasterData, started: number, actorId: string, requestId: string): Promise<Outcome> {
    let telemetry = telemetryOf(parser);
    const evaluation = (status: 'success' | 'error' | 'timeout') => ({ feature: 'order_parser', ...telemetry, execution: 'provider', provider_called: true, status, latency_ms: Date.now() - started });
    const classification = detectOrderService(text, master.services.map((service) => service.code));
    let raw: RawParse;
    try {
      raw = await parser.parse(text, master.context, (value) => { telemetry = value; });
      const deterministicService = classification.conflict ? null : classification.code;
      raw = scopeRawParse(raw, deterministicService ?? raw.service_code ?? null);
      if (deterministicService) raw.service_code = deterministicService;
    } catch (error) {
      const code = error instanceof OrderParserError ? error.code : 'PROVIDER_ERROR';
      await db.insert(aiParserLogs).values({ actorId, requestId, model: parser.model, status: 'ERROR', errorCode: code, textLength: text.length, matches: { evaluation: evaluation(code === 'TIMEOUT' ? 'timeout' : 'error') } });
      throw new AppError(code === 'TIMEOUT' ? 504 : 502, 'AI_PARSER_FAILED', 'AI tidak dapat membaca chat ini saat ini. Isi form secara manual atau coba lagi.');
    }
    // Explicit name-only labels outrank provider guesses, including a name wrongly returned as an address.
    const explicit = localOrderDraft(text);
    if (explicit.pickup_outlet_name && explicit.pickup_outlet_name.toLowerCase() !== raw.pickup_outlet_name?.trim().toLowerCase()) {
      raw.pickup_outlet_name = explicit.pickup_outlet_name;
      const identified = master.outletRows.find((row) => row.id === raw.pickup_outlet_id);
      if (identified && identified.name.toLowerCase() !== explicit.pickup_outlet_name.toLowerCase()) raw.pickup_outlet_id = null;
      if (raw.pickup_address?.trim().toLowerCase() === explicit.pickup_outlet_name.toLowerCase()) raw.pickup_address = null;
    }
    if (explicit.pickup_address) raw.pickup_address = explicit.pickup_address;
    return { raw, checks: [], unread: [], regions: { chat: [], ai: null }, readBy: 'AI', model: parser.model, errorCode: null, evaluation: evaluation('success') };
  }

  /** Semua hasil baca, dari mana pun asalnya, dicocokkan dengan master data sebelum sampai ke form. */
  async function verify(outcome: Outcome, master: MasterData, areaId: string, textLength: number, actorId: string, requestId: string) {
    const { raw } = outcome; const { services, outletRows, productRows, regionByKey } = master;
    const checks = [...outcome.checks]; const warnings: string[] = [];
    const service = services.find((item) => item.code === raw.service_code) ?? null;
    if (raw.service_code && !service) warnings.push('Layanan tidak dikenali, pilih manual.');
    const masterRegion = (name: string | null | undefined): string | null => (name ? regionByKey.get(regionKey(name)) ?? null : null);
    let regionName = masterRegion(raw.destination_region);
    if (raw.destination_region && !regionName) warnings.push('Wilayah tujuan "' + raw.destination_region + '" belum ada di tarif ongkir, pilih manual.');
    const items = (raw.items ?? []).flatMap((item) => (productRows.some((row) => row.id === item.product_id) ? [{ product_id: item.product_id, quantity: item.quantity }] : []));
    if ((raw.items ?? []).length !== items.length) warnings.push('Sebagian produk tidak ada di katalog dan diabaikan.');
    let whatsapp: string | null = null;
    if (raw.customer_whatsapp) {
      const normalized = draftWhatsapp(raw.customer_whatsapp);
      if (normalized) whatsapp = normalizeWhatsapp(normalized); else warnings.push('Nomor WhatsApp pelanggan tidak valid.');
    }
    const [known] = whatsapp ? await db.select({ name: customers.name }).from(customers).where(and(eq(customers.whatsappNumber, whatsapp), isNull(customers.deletedAt))) : [];

    // The name written in the chat is the outlet name even when it is not in master data; the address stays separate (Owner, 6 Okt 2026).
    const outletName = raw.pickup_outlet_name ? cleanOutletName(raw.pickup_outlet_name).name || null : null;
    const outlet = outletRows.find((item) => item.id === raw.pickup_outlet_id) ?? (outcome.readBy === 'AI' ? null : findOutlet(outletName, master));
    const pickupRegion = masterRegion(raw.pickup_region) ?? (raw.pickup_address ? null : masterRegion(outlet?.region));

    // Pilihan region bila chat tidak menyebutnya dengan pasti: desa yang mirip di chat, order sebelumnya, lalu saran AI. Hanya alamat yang sama dari
    // pelanggan yang sama yang langsung diisikan.
    const region_candidates: { name: string; source: 'CHAT' | 'ORDER_LAMA' | 'AI'; orders: number }[] = [];
    const offer = (name: string | null, source: 'CHAT' | 'ORDER_LAMA' | 'AI', total: number): void => { if (name && name !== regionName && !region_candidates.some((item) => item.name === name)) region_candidates.push({ name, source, orders: total }); };
    if (outcome.readBy !== 'AI' && !regionName) {
      const past = raw.destination_address ? await pastRegions(db, areaId, raw.destination_address, whatsapp) : { same: null, regions: [] };
      regionName = masterRegion(past.same);
      if (regionName) checks.push({ field: 'destination_region', reason: 'Diambil dari order sebelumnya dengan alamat yang sama.' });
      for (const name of outcome.regions.chat) offer(masterRegion(name), 'CHAT', 0);
      if (!regionName) for (const item of past.regions) offer(masterRegion(item.name), 'ORDER_LAMA', item.orders);
      offer(masterRegion(outcome.regions.ai), 'AI', 0);
    } else for (const name of outcome.regions.chat) offer(masterRegion(name), 'CHAT', 0);
    const confidence = raw.confidence === undefined ? null : Math.round(raw.confidence * 100) / 100;

    await db.insert(aiParserLogs).values({
      actorId, requestId, model: outcome.model, status: outcome.errorCode ? 'ERROR' : 'OK', errorCode: outcome.errorCode, serviceDetected: service?.code ?? null, confidence: confidence === null ? null : confidence.toFixed(2), textLength,
      matches: { region: Boolean(regionName), outlet: Boolean(outlet), items: items.length, customer: Boolean(known), read_by: outcome.readBy, checks: checks.length, unread: outcome.unread.length, evaluation: outcome.evaluation },
    });

    const recipientPhone = raw.recipient_whatsapp ? draftWhatsapp(raw.recipient_whatsapp) : null;
    return {
      service_code: service?.code ?? null, customer_name: raw.customer_name ?? known?.name ?? null, customer_whatsapp: whatsapp, customer_known: Boolean(known),
      recipient_name: service?.code === 'ED_SEND' ? raw.recipient_name ?? null : null,
      recipient_whatsapp: service?.code === 'ED_SEND' && recipientPhone ? normalizeWhatsapp(recipientPhone) : null,
      pickup: { outlet_id: outlet?.id ?? null, outlet_name: outletName ?? outlet?.name ?? null, address: raw.pickup_address ?? outlet?.address ?? null, region_name: pickupRegion },
      destination: { address: raw.destination_address ?? null, region_name: regionName, region_candidates },
      items, item_description: raw.item_description ?? null, payment_method: raw.payment_method ?? null, notes: raw.notes ?? null, confidence, warnings,
      delivery_fee_payer: raw.delivery_fee_payer ?? null, passenger_count: raw.passenger_count ?? null, scheduled_at: raw.scheduled_at ?? null, schedule_text: raw.schedule_text ?? null,
      purchase_amount: raw.purchase_amount ?? null, map_link: raw.map_link ?? null,
      read_by: outcome.readBy, checks: checks.map((check) => ({ ...check, label: CHAT_FIELD_LABELS[check.field] })), unread: outcome.unread,
    };
  }
}

/** Outlet terdaftar dengan nama yang persis sama. Nama yang hanya mirip bisa cabang atau warung lain, jadi tidak dipakai. */
function findOutlet(name: string | null | undefined, master: MasterData): MasterData['outletRows'][number] | null {
  const normal = (value: string): string => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const wanted = name ? normal(name) : '';
  if (wanted.length < 3) return null;
  const found = master.outletRows.filter((row) => normal(row.name) === wanted);
  return found.length === 1 ? found[0]! : null;
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

/** `assistant` = AI bawaan server (Groq atau Gemini). AI yang disetel Owner di Pengaturan > Parser Order dipakai lebih dulu bila aktif. */
export function registerParserRoutes(app: FastifyInstance, db: Database, parser: OrderParser, authenticate: Authenticate, settings?: OrderParserSettings, assistant: OrderParser | null = null) {
  const service = createParserService(db, parser, async () => (await settings?.provider()) ?? assistant ?? (isRules(parser) ? null : parser));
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
    return envelope(request, await service.parse(principal, adminParseSchema.parse(request.body), request.id));
  });
  app.get('/api/v1/admin/order-parser', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'orders.correct');
    return envelope(request, service.status());
  });
  app.post('/api/v1/admin/orders/parse', { bodyLimit: 16_384, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => {
    const principal = await authenticate(request);
    return envelope(request, await service.parseForAdmin(principal, adminParseSchema.parse(request.body), request.id));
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
