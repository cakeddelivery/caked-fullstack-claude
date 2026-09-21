import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, isNull, sql } from 'drizzle-orm';
import type { FileStorage } from '../../adapters/storage.js';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { fileAssets } from '../../db/schema.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import type { MessagingSettings } from './messaging.js';

// A key that passes the storage key pattern but never exists: a "not found" answer proves the storage is reachable and the credentials work.
const PROBE_KEY = 'healthcheck/2000/01/00000000000000000000000000000000.png';

async function probeStorage(storage: FileStorage): Promise<{ ok: boolean; message: string }> {
  try { await storage.read(PROBE_KEY); return { ok: true, message: 'Terhubung.' }; }
  catch (error) {
    const info = error as { name?: string; code?: string; $metadata?: { httpStatusCode?: number } };
    if (info.code === 'ENOENT' || info.name === 'NoSuchKey' || info.$metadata?.httpStatusCode === 404) return { ok: true, message: 'Terhubung.' };
    return { ok: false, message: 'Penyimpanan tidak dapat diakses (' + (info.code ?? info.name ?? 'kesalahan') + '). Periksa konfigurasi dan izin.' };
  }
}

/** Read-only picture of what the server is connected to. Credentials for these live in the server environment, never in the database or this screen. */
export function createSystemStatus(db: Database, storage: FileStorage, config: Config, messaging: MessagingSettings) {
  return {
    async status(principal: Principal) {
      await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage');
      const started = Date.now();
      let database: { ok: boolean; latency_ms: number | null; version: string | null; size_bytes: number | null; migrations: number | null; message: string };
      try {
        const rows = await db.execute(sql`select version() as version, pg_database_size(current_database())::bigint as size`);
        const first = (rows as unknown as { version: string; size: string }[])[0];
        let migrations: number | null = null;
        try { migrations = Number(((await db.execute(sql`select count(*)::int as total from drizzle.__drizzle_migrations`)) as unknown as { total: number }[])[0]?.total ?? 0); } catch { migrations = null; }
        database = { ok: true, latency_ms: Date.now() - started, version: (first?.version ?? '').split(' on ')[0] ?? null, size_bytes: Number(first?.size ?? 0), migrations, message: 'Terhubung.' };
      } catch {
        database = { ok: false, latency_ms: null, version: null, size_bytes: null, migrations: null, message: 'Database tidak dapat diakses.' };
      }
      const [files] = await db.select({ total: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${fileAssets.sizeBytes}), 0)::bigint` }).from(fileAssets).where(and(isNull(fileAssets.deletedAt)));
      const probe = await probeStorage(storage);
      return {
        environment: config.nodeEnv,
        database,
        storage: {
          kind: config.objectStorage ? 'R2' : 'LOCAL', label: config.objectStorage ? 'Cloudflare R2 / S3' : 'Folder di server ini',
          bucket: config.objectStorage?.bucket ?? null, files: files?.total ?? 0, total_bytes: Number(files?.bytes ?? 0), ok: probe.ok, message: probe.message,
        },
        messaging: await messaging.status(principal),
      };
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerSystemRoutes(app: FastifyInstance, status: ReturnType<typeof createSystemStatus>, authenticate: Authenticate) {
  app.get('/api/v1/admin/system/status', async (request) => ({ data: await status.status(await authenticate(request)), meta: { request_id: request.id } }));
}
