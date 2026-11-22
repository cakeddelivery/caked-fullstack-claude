import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { appSettings } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { PROGRESS_TYPES } from '../orders/contracts.js';

/**
 * Jeda antar progress per tahap (Cak Ed, 22 Nov 2026): the Owner sets, for each progress step, how long after the previous step the
 * driver must wait before pressing it (0 = no wait). A step without a stored value uses the server default (PROGRESS_GAP_SECONDS).
 */
export const PROGRESS_GAPS_KEY = 'progress_gaps';
export const PROGRESS_GAP_MAX_SECONDS = 1800;
export type ProgressGapType = (typeof PROGRESS_TYPES)[number];
export type ProgressGaps = Record<ProgressGapType, number>;

const seconds = z.number().int().min(0).max(PROGRESS_GAP_MAX_SECONDS);
const updateSchema = z.object({ gaps: z.object(Object.fromEntries(PROGRESS_TYPES.map((type) => [type, seconds])) as Record<ProgressGapType, typeof seconds>).strict() }).strict();

type Store = Pick<Database, 'select'>;

export async function loadProgressGaps(store: Store, fallback: number): Promise<ProgressGaps> {
  const [row] = await store.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, PROGRESS_GAPS_KEY));
  const stored = ((row?.value ?? {}) as { gaps?: Record<string, unknown> }).gaps ?? {};
  return Object.fromEntries(PROGRESS_TYPES.map((type) => {
    const parsed = seconds.safeParse(stored[type]);
    return [type, parsed.success ? parsed.data : fallback];
  })) as ProgressGaps;
}

export function registerProgressGapSettings(app: FastifyInstance, db: Database, fallback: number, authenticate: (request: FastifyRequest) => Promise<Principal>) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/admin/settings/progress-gaps', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'masterdata.read');
    return envelope(request, { gaps: await loadProgressGaps(db, fallback), default_seconds: fallback, max_seconds: PROGRESS_GAP_MAX_SECONDS });
  });
  app.put('/api/v1/admin/settings/progress-gaps', async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage');
    const input = updateSchema.parse(request.body);
    const before = await loadProgressGaps(db, fallback);
    await db.transaction(async (tx) => {
      await tx.insert(appSettings).values({ key: PROGRESS_GAPS_KEY, value: input, updatedBy: actor.user.id })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: input, updatedBy: actor.user.id, updatedAt: new Date() } });
      await writeAudit(tx, { actorId: actor.user.id, action: 'settings.progress_gaps.updated', entityType: 'app_setting', entityId: null, correlationId: request.id, before, after: input.gaps });
    });
    return envelope(request, { gaps: input.gaps, default_seconds: fallback, max_seconds: PROGRESS_GAP_MAX_SECONDS });
  });
}
