import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database } from '../../db/client.js';
import { appSettings, fileAssets } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

const text = (max: number, min = 1) => z.string().trim().min(min).max(max);

const brandingSchema = z.object({
  business_name: text(80, 2), tagline: text(120).nullable(), footer_note: text(400).nullable(),
  company_address: text(300).nullable().optional(), company_phone: text(30).nullable().optional(),
  transfer_accounts: z.array(z.object({ bank: text(60, 2), account_number: z.string().trim().regex(/^\d{5,30}$/), holder: text(80, 2) }).strict()).max(5),
}).strict();
const logoSchema = z.object({ image: z.string().min(64).max(1_400_000) }).strict();

export type Branding = z.infer<typeof brandingSchema> & { logo_file_id: string | null; qris_file_id: string | null };
const DEFAULT_BRANDING: Branding = { business_name: 'CAK ED INDONESIA', tagline: null, footer_note: null, company_address: null, company_phone: null, transfer_accounts: [], logo_file_id: null, qris_file_id: null };
const KEY = 'branding';

/** Branding as stored, for other modules that print the company letterhead (invoice, laporan). */
export async function loadBranding(db: Database): Promise<Branding> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, KEY));
  return row ? { ...DEFAULT_BRANDING, ...(row.value as Partial<Branding>) } : DEFAULT_BRANDING;
}

export function createSettingsService(db: Database, storage: FileStorage) {
  async function load(): Promise<Branding> {
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, KEY));
    return row ? { ...DEFAULT_BRANDING, ...(row.value as Partial<Branding>) } : DEFAULT_BRANDING;
  }
  async function save(value: Branding, actorId: string) {
    await db.insert(appSettings).values({ key: KEY, value, updatedBy: actorId }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: actorId, updatedAt: new Date() } });
  }
  const publicView = (value: Branding) => ({
    business_name: value.business_name, tagline: value.tagline, footer_note: value.footer_note, company_address: value.company_address, company_phone: value.company_phone,
    transfer_accounts: value.transfer_accounts, logo_url: value.logo_file_id ? '/api/v1/public/branding/logo' : null, qris_url: value.qris_file_id ? '/api/v1/public/branding/qris' : null,
  });

  return {
    async publicBranding() { return publicView(await load()); },

    async logo() {
      const branding = await load();
      if (!branding.logo_file_id) throw new AppError(404, 'NOT_FOUND', 'Logo belum diatur.');
      const [asset] = await db.select().from(fileAssets).where(eq(fileAssets.id, branding.logo_file_id));
      if (!asset || asset.visibility !== 'PUBLIC') throw new AppError(404, 'NOT_FOUND', 'Logo belum diatur.');
      return { bytes: await storage.read(asset.objectKey), mimeType: asset.mimeType };
    },

    /** The static QRIS the Owner uploads for driver top-ups; public on purpose, like the logo (a QRIS is meant to be scanned). */
    async qris() {
      const branding = await load();
      if (!branding.qris_file_id) throw new AppError(404, 'NOT_FOUND', 'QRIS belum diatur.');
      const [asset] = await db.select().from(fileAssets).where(eq(fileAssets.id, branding.qris_file_id));
      if (!asset || asset.visibility !== 'PUBLIC') throw new AppError(404, 'NOT_FOUND', 'QRIS belum diatur.');
      return { bytes: await storage.read(asset.objectKey), mimeType: asset.mimeType };
    },

    async adminGet(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'settings.system.read');
      const value = await load();
      return { ...publicView(value), logo_file_id: value.logo_file_id };
    },

    async update(principal: Principal, input: z.infer<typeof brandingSchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', true);
      const before = await load();
      await save({ ...input, logo_file_id: before.logo_file_id, qris_file_id: before.qris_file_id }, actor.user.id);
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.branding.updated', entityType: 'app_setting', entityId: null, before: { business_name: before.business_name }, after: { business_name: input.business_name, accounts: input.transfer_accounts.length } });
      return publicView(await load());
    },

    async setLogo(principal: Principal, input: z.infer<typeof logoSchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', true);
      const image = decodeImageDataUrl(input.image, 'image');
      const stored = await storage.put(image.bytes, image.extension, 'branding');
      const [asset] = await db.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: image.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'BRANDING', ownerId: null, visibility: 'PUBLIC', uploadedBy: actor.user.id }).returning({ id: fileAssets.id });
      const before = await load();
      await save({ ...before, logo_file_id: asset!.id }, actor.user.id);
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.logo.updated', entityType: 'app_setting', entityId: null, after: { file_id: asset!.id } });
      return publicView(await load());
    },

    async setQris(principal: Principal, input: z.infer<typeof logoSchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', true);
      const image = decodeImageDataUrl(input.image, 'image');
      const stored = await storage.put(image.bytes, image.extension, 'branding');
      const [asset] = await db.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: image.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'BRANDING', ownerId: null, visibility: 'PUBLIC', uploadedBy: actor.user.id }).returning({ id: fileAssets.id });
      const before = await load();
      await save({ ...before, qris_file_id: asset!.id }, actor.user.id);
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.qris.updated', entityType: 'app_setting', entityId: null, after: { file_id: asset!.id } });
      return publicView(await load());
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerSettingsRoutes(app: FastifyInstance, db: Database, storage: FileStorage, authenticate: Authenticate) {
  const service = createSettingsService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });

  app.get('/api/v1/public/branding', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => reply.header('cache-control', 'public, max-age=60').send(envelope(request, await service.publicBranding())));
  app.get('/api/v1/public/branding/logo', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (_request, reply) => {
    const file = await service.logo();
    return reply.header('cache-control', 'public, max-age=300').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").type(file.mimeType).send(file.bytes);
  });
  app.get('/api/v1/public/branding/qris', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (_request, reply) => {
    const file = await service.qris();
    return reply.header('cache-control', 'public, max-age=300').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").type(file.mimeType).send(file.bytes);
  });
  app.get('/api/v1/admin/settings/branding', async (request) => envelope(request, await service.adminGet(await authenticate(request))));
  app.put('/api/v1/admin/settings/branding', async (request) => envelope(request, await service.update(await authenticate(request), brandingSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/settings/logo', { bodyLimit: 1_800_000 }, async (request) => envelope(request, await service.setLogo(await authenticate(request), logoSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/settings/qris', { bodyLimit: 1_800_000 }, async (request) => envelope(request, await service.setQris(await authenticate(request), logoSchema.parse(request.body), request.id)));
}
