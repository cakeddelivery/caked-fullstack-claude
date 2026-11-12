import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { appSettings } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { DEFAULT_SOUND_SETTINGS, PROGRESS_STEPS, SOUND_CUES, SOUND_IDS, SOUND_ROLES, type SoundSettings } from '../../shared/sound-catalog.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

export const SOUND_SETTINGS_KEY = 'notification_sounds';

const cueSchema = z.object({ enabled: z.boolean(), sound: z.enum(SOUND_IDS), voice: z.boolean(), roles: z.array(z.enum(SOUND_ROLES)).max(SOUND_ROLES.length) }).strict();
const schema = z.object({ cues: z.object(Object.fromEntries(SOUND_CUES.map((cue) => [cue, cueSchema])) as Record<(typeof SOUND_CUES)[number], typeof cueSchema>).strict(), progress_steps: z.array(z.enum(PROGRESS_STEPS as [string, ...string[]])).max(PROGRESS_STEPS.length) }).strict();

/** Cak Ed, 12 Nov 2026: sound cues (order completed, driver reward) with a sound chosen by the admin. Unknown or missing values fall back to the defaults. */
export async function loadSoundSettings(db: Database): Promise<SoundSettings> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, SOUND_SETTINGS_KEY));
  const stored = (row?.value ?? {}) as { cues?: Record<string, unknown>; progress_steps?: unknown };
  const cues = { ...DEFAULT_SOUND_SETTINGS.cues };
  for (const cue of SOUND_CUES) {
    const parsed = cueSchema.safeParse(stored.cues?.[cue]);
    if (parsed.success) cues[cue] = parsed.data;
  }
  const steps = z.array(z.enum(PROGRESS_STEPS as [string, ...string[]])).safeParse(stored.progress_steps);
  return { cues, progress_steps: (steps.success ? steps.data : DEFAULT_SOUND_SETTINGS.progress_steps) as SoundSettings['progress_steps'] };
}

export function registerSoundSettings(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  // Every signed-in device reads the choice (driver and staff apps play the sound); only the Owner changes it.
  app.get('/api/v1/settings/sounds', async (request) => {
    await authenticate(request);
    return envelope(request, await loadSoundSettings(db));
  });
  app.put('/api/v1/admin/settings/sounds', async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage');
    const input = schema.parse(request.body);
    const before = await loadSoundSettings(db);
    await db.transaction(async (tx) => {
      await tx.insert(appSettings).values({ key: SOUND_SETTINGS_KEY, value: input, updatedBy: actor.user.id })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: input, updatedBy: actor.user.id, updatedAt: new Date() } });
      await writeAudit(tx, { actorId: actor.user.id, action: 'settings.notification_sounds.updated', entityType: 'app_setting', entityId: null, correlationId: request.id, before, after: input });
    });
    return envelope(request, input);
  });
}
