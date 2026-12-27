import type { FastifyInstance, FastifyRequest } from 'fastify';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { appSettings, fileAssets } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { APP_ROLES, buildManifest, isAppRole, type AppRole } from '../../shared/app-manifest.js';
import { AppError } from '../../shared/errors.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import { portalKindOf } from '../../shared/portal-host.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

/** Upload rules shown to the Admin as a hint and enforced here: PNG, square, 512-1024 px, at most 500 KB. */
export const APP_ICON_LIMITS = { format: 'PNG', min_px: 512, max_px: 1024, max_bytes: 500_000 } as const;
const uploadSchema = z.object({ image: z.string().min(64).max(700_000) }).strict();

type Stored = { icons: Partial<Record<AppRole, string>>; version: number };
const KEY = 'app_icons';
const roleParam = z.object({ role: z.enum(['admin', 'driver', 'merchant']) });

/** Reads width and height from the PNG header (signature, then the IHDR chunk), so a wrong-sized icon is refused before it is stored. */
export function pngSize(bytes: Buffer): { width: number; height: number } | null {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(signature) || bytes.subarray(12, 16).toString('latin1') !== 'IHDR') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

export function createAppIconService(db: Database, storage: FileStorage) {
  async function load(): Promise<Stored> {
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, KEY));
    const value = (row?.value ?? {}) as Partial<Stored>;
    return { icons: value.icons ?? {}, version: value.version ?? 0 };
  }
  async function save(value: Stored, actorId: string) {
    await db.insert(appSettings).values({ key: KEY, value, updatedBy: actorId }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: actorId, updatedAt: new Date() } });
  }
  const view = (value: Stored) => ({
    limits: APP_ICON_LIMITS,
    roles: APP_ROLES.map((role) => ({ role, custom: Boolean(value.icons[role]), url: '/api/v1/public/app-icon/' + role + '?v=' + value.version })),
  });
  return {
    /** Version number when this role has an uploaded icon, else null (the default icons apply). */
    async customVersion(role: AppRole): Promise<number | null> { const value = await load(); return value.icons[role] ? value.version : null; },
    async icon(role: AppRole): Promise<{ bytes: Buffer; mimeType: string }> {
      const fileId = (await load()).icons[role];
      if (fileId) {
        const [asset] = await db.select().from(fileAssets).where(eq(fileAssets.id, fileId));
        if (asset && asset.visibility === 'PUBLIC') return { bytes: await storage.read(asset.objectKey), mimeType: asset.mimeType };
      }
      return { bytes: await readFile(join(process.cwd(), 'public', 'icons', 'icon-512.png')), mimeType: 'image/png' };
    },
    async adminGet(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'settings.system.read');
      return view(await load());
    },
    async set(principal: Principal, role: AppRole, input: z.infer<typeof uploadSchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', true);
      const image = decodeImageDataUrl(input.image, 'image', APP_ICON_LIMITS.max_bytes);
      if (image.mimeType !== 'image/png') throw new AppError(400, 'VALIDATION_ERROR', 'Logo aplikasi harus berformat PNG.', [{ field: 'image', code: 'invalid_string' }]);
      const size = pngSize(image.bytes);
      if (!size) throw new AppError(400, 'VALIDATION_ERROR', 'Berkas bukan gambar PNG yang valid.', [{ field: 'image', code: 'invalid_string' }]);
      if (size.width !== size.height) throw new AppError(400, 'VALIDATION_ERROR', 'Logo aplikasi harus persegi (lebar sama dengan tinggi). Gambar ini ' + size.width + ' x ' + size.height + ' px.', [{ field: 'image', code: 'invalid_string' }]);
      if (size.width < APP_ICON_LIMITS.min_px || size.width > APP_ICON_LIMITS.max_px) throw new AppError(400, 'VALIDATION_ERROR', 'Ukuran logo harus antara ' + APP_ICON_LIMITS.min_px + ' dan ' + APP_ICON_LIMITS.max_px + ' px. Gambar ini ' + size.width + ' x ' + size.height + ' px.', [{ field: 'image', code: 'too_big' }]);
      const stored = await storage.put(image.bytes, image.extension, 'branding');
      const [asset] = await db.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: image.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'APP_ICON', ownerId: null, visibility: 'PUBLIC', uploadedBy: actor.user.id }).returning({ id: fileAssets.id });
      const before = await load();
      await save({ icons: { ...before.icons, [role]: asset!.id }, version: before.version + 1 }, actor.user.id);
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.app_icon.updated', entityType: 'app_setting', entityId: null, after: { role, file_id: asset!.id } });
      return view(await load());
    },
    async reset(principal: Principal, role: AppRole, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', true);
      const before = await load();
      const icons = { ...before.icons };
      delete icons[role];
      await save({ icons, version: before.version + 1 }, actor.user.id);
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.app_icon.reset', entityType: 'app_setting', entityId: null, after: { role } });
      return view(await load());
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerAppIconRoutes(app: FastifyInstance, db: Database, storage: FileStorage, config: Config, authenticate: Authenticate) {
  const service = createAppIconService(db, storage);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const limit = { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } };
  // The manifest is built per host: admin./driver./merchant. each name and icon their own app; other hosts keep the generic one.
  app.get('/manifest.webmanifest', async (request, reply) => {
    const kind = portalKindOf(config, request.headers.host);
    const version = isAppRole(kind) ? await service.customVersion(kind) : null;
    return reply.header('cache-control', 'no-cache').type('application/manifest+json; charset=utf-8').send(JSON.stringify(buildManifest(kind, version)));
  });
  app.get('/api/v1/public/app-icon/:role', limit, async (request, reply) => {
    const { role } = roleParam.parse(request.params);
    const file = await service.icon(role);
    return reply.header('cache-control', 'public, max-age=300').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").type(file.mimeType).send(file.bytes);
  });
  app.get('/api/v1/admin/settings/app-icons', async (request) => envelope(request, await service.adminGet(await authenticate(request))));
  app.post('/api/v1/admin/settings/app-icons/:role', { bodyLimit: 800_000 }, async (request) => envelope(request, await service.set(await authenticate(request), roleParam.parse(request.params).role, uploadSchema.parse(request.body), request.id)));
  app.delete('/api/v1/admin/settings/app-icons/:role', async (request) => envelope(request, await service.reset(await authenticate(request), roleParam.parse(request.params).role, request.id)));
}
