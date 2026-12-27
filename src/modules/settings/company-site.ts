import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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
const contentSchema = z.object({ hero_title: text(120, 3), hero_description: text(400, 3), primary_label: text(40), secondary_label: text(40) }).strict();
const bannerSchema = z.object({ image: z.string().min(64).max(1_400_000) }).strict();

type CompanySite = z.infer<typeof contentSchema> & { banner_file_id: string | null; version: number };
const DEFAULT_SITE: CompanySite = {
  hero_title: 'Antar cepat, belanja mudah, sampai selamat.',
  hero_description: 'Antar makanan, belanja kebutuhan, kirim paket, sampai ojek dan mobil, dikerjakan mitra driver Cak Ed yang siap di sekitar Anda.',
  primary_label: 'Pesan di Marketplace', secondary_label: 'Chat WhatsApp', banner_file_id: null, version: 0,
};
const KEY = 'company_site';
const BANNER_FILES = ['banner-hero.jpg', 'banner-hero.png'];

/**
 * The company site is static files served by Caddy, so it keeps working when the app is down. Saving here stores the
 * values in the database and then writes `site-config.json` (plus the banner image) into the folder Caddy serves.
 */
export function createCompanySiteService(db: Database, storage: FileStorage, siteDir: string | undefined) {
  async function load(): Promise<CompanySite> {
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, KEY));
    return row ? { ...DEFAULT_SITE, ...(row.value as Partial<CompanySite>) } : DEFAULT_SITE;
  }
  async function save(value: CompanySite, actorId: string) {
    await db.insert(appSettings).values({ key: KEY, value, updatedBy: actorId }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: actorId, updatedAt: new Date() } });
  }
  async function banner(value: CompanySite): Promise<{ bytes: Buffer; mimeType: string; file: string } | null> {
    if (!value.banner_file_id) return null;
    const [asset] = await db.select().from(fileAssets).where(eq(fileAssets.id, value.banner_file_id));
    if (!asset || asset.visibility !== 'PUBLIC') return null;
    return { bytes: await storage.read(asset.objectKey), mimeType: asset.mimeType, file: asset.mimeType === 'image/png' ? 'banner-hero.png' : 'banner-hero.jpg' };
  }
  /** Returns false when no site folder is configured (local development) or the write failed; the saved values stay in the database either way. */
  async function publish(value: CompanySite): Promise<boolean> {
    if (!siteDir) return false;
    try {
      await mkdir(siteDir, { recursive: true });
      const image = await banner(value);
      if (image) await writeFile(join(siteDir, image.file), image.bytes);
      for (const stale of (await readdir(siteDir)).filter((name) => BANNER_FILES.includes(name) && name !== image?.file)) await rm(join(siteDir, stale), { force: true });
      const config = { hero_title: value.hero_title, hero_description: value.hero_description, primary_label: value.primary_label, secondary_label: value.secondary_label, banner_file: image?.file ?? null, version: value.version };
      const temp = join(siteDir, '.site-config.json.tmp');
      await writeFile(temp, JSON.stringify(config));
      await rename(temp, join(siteDir, 'site-config.json'));
      return true;
    } catch { return false; }
  }
  const view = (value: CompanySite, published: boolean | null) => ({
    hero_title: value.hero_title, hero_description: value.hero_description, primary_label: value.primary_label, secondary_label: value.secondary_label,
    banner_url: value.banner_file_id ? '/api/v1/public/company-site/banner?v=' + value.version : null, publish_configured: Boolean(siteDir), published,
  });
  async function change(principal: Principal, requestId: string, action: string, next: (before: CompanySite) => Promise<CompanySite>) {
    const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', true);
    const before = await load();
    const value = await next(before);
    await save(value, actor.user.id);
    await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action, entityType: 'app_setting', entityId: null, before: { hero_title: before.hero_title }, after: { hero_title: value.hero_title } });
    return view(value, await publish(value));
  }

  return {
    async bannerImage() {
      const image = await banner(await load());
      if (!image) throw new AppError(404, 'NOT_FOUND', 'Banner belum diatur.');
      return image;
    },
    async adminGet(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'settings.system.read');
      return view(await load(), null);
    },
    update: (principal: Principal, input: z.infer<typeof contentSchema>, requestId: string) =>
      change(principal, requestId, 'settings.company_site.updated', async (before) => ({ ...before, ...input, version: before.version + 1 })),
    setBanner: (principal: Principal, input: z.infer<typeof bannerSchema>, requestId: string) =>
      change(principal, requestId, 'settings.company_site.banner_updated', async (before) => {
        const image = decodeImageDataUrl(input.image, 'image', 900_000);
        const stored = await storage.put(image.bytes, image.extension, 'branding');
        const [asset] = await db.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: image.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'BRANDING', ownerId: null, visibility: 'PUBLIC', uploadedBy: principal.userId }).returning({ id: fileAssets.id });
        return { ...before, banner_file_id: asset!.id, version: before.version + 1 };
      }),
    resetBanner: (principal: Principal, requestId: string) =>
      change(principal, requestId, 'settings.company_site.banner_reset', async (before) => ({ ...before, banner_file_id: null, version: before.version + 1 })),
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerCompanySiteRoutes(app: FastifyInstance, db: Database, storage: FileStorage, siteDir: string | undefined, authenticate: Authenticate) {
  const service = createCompanySiteService(db, storage, siteDir);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/public/company-site/banner', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (_request, reply) => {
    const file = await service.bannerImage();
    return reply.header('cache-control', 'public, max-age=300').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").type(file.mimeType).send(file.bytes);
  });
  app.get('/api/v1/admin/settings/company-site', async (request) => envelope(request, await service.adminGet(await authenticate(request))));
  app.put('/api/v1/admin/settings/company-site', async (request) => envelope(request, await service.update(await authenticate(request), contentSchema.parse(request.body), request.id)));
  app.post('/api/v1/admin/settings/company-site/banner', { bodyLimit: 1_800_000 }, async (request) => envelope(request, await service.setBanner(await authenticate(request), bannerSchema.parse(request.body), request.id)));
  app.delete('/api/v1/admin/settings/company-site/banner', async (request) => envelope(request, await service.resetBanner(await authenticate(request), request.id)));
}
