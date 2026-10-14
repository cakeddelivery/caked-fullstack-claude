import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { appSettings } from '../../db/schema.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { sealValue, openValue } from '../../shared/security.js';
import { createKelontongOrderParser } from '../../adapters/kelontong-order-parser.js';
import { writeAudit } from '../../shared/audit.js';

const KEY = 'order_parser_experiment';
// Configuration only: no provider transport until documentation, combo and key are verified.
const ENDPOINT = 'https://api.kelontongai.id/v1';
export const parserSettingsSchema = z.object({
  two_stage: z.boolean(), endpoint: z.literal(ENDPOINT), combo: z.string().max(160),
  api_key: z.string().min(1).max(500).optional(), clear_key: z.boolean().optional(),
}).strict();
type Stored = { two_stage?: boolean; endpoint?: string; combo?: string; key_sealed?: string | null };

export function createOrderParserSettings(db: Database, secret: string) {
  async function stored(): Promise<Stored> {
    const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEY));
    return (row?.value ?? {}) as Stored;
  }
  async function status() {
    const value = await stored();
    const key = openValue(value.key_sealed ?? '', secret, 'order-parser-kelontongai');
    const ready = value.two_stage === true && value.endpoint === ENDPOINT && value.combo === 'combo:ai-parser-form' && Boolean(key);
    return { two_stage: value.two_stage === true, endpoint: ENDPOINT, combo: value.combo ?? '', key_saved: Boolean(value.key_sealed), ai_ready: ready,
      setup_reason: ready ? 'KelontongAI siap; kegagalan provider ditampilkan tanpa fallback diam-diam. Driver wajib memeriksa saran.' : !value.two_stage ? 'Mode legacy aktif. Aktifkan eksperimen untuk AI.' : value.combo !== 'combo:ai-parser-form' ? 'Combo harus persis combo:ai-parser-form.' : !key ? 'API key belum tersimpan atau tidak dapat dibuka.' : 'Endpoint tidak valid.' };
  }
  return {
    status,
    async provider() {
      const value = await stored();
      const key = openValue(value.key_sealed ?? '', secret, 'order-parser-kelontongai');
      if (value.two_stage !== true || value.endpoint !== ENDPOINT || value.combo !== 'combo:ai-parser-form' || !key) return null;
      return createKelontongOrderParser(key);
    },
    async view(principal: Principal) { await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage'); return status(); },
    async save(principal: Principal, input: z.infer<typeof parserSettingsSchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', true);
      const previous = await stored();
      const value: Stored = { two_stage: input.two_stage, endpoint: input.endpoint, combo: input.combo,
        key_sealed: input.clear_key ? null : input.api_key ? sealValue(input.api_key, secret, 'order-parser-kelontongai') : previous.key_sealed ?? null };
      await db.transaction(async tx => {
        await tx.insert(appSettings).values({ key: KEY, value, updatedBy: actor.user.id }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: actor.user.id, updatedAt: new Date() } });
        // app_setting keys are not UUID audit entity IDs; never audit credentials or ciphertext.
        await writeAudit(tx, { actorId: actor.user.id, action: 'ORDER_PARSER_SETTINGS_UPDATED', entityType: 'app_setting', entityId: null, correlationId: requestId,
          before: { two_stage: previous.two_stage === true }, after: { two_stage: input.two_stage, key_saved: Boolean(value.key_sealed) }, metadata: { setting_key: KEY } });
      });
      return status();
    },
  };
}
export type OrderParserSettings = ReturnType<typeof createOrderParserSettings>;
export function registerOrderParserSettings(app: FastifyInstance, settings: OrderParserSettings, authenticate: (request: FastifyRequest) => Promise<Principal>) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/admin/settings/order-parser', async request => envelope(request, await settings.view(await authenticate(request))));
  app.put('/api/v1/admin/settings/order-parser', { bodyLimit: 4096 }, async request => envelope(request, await settings.save(await authenticate(request), parserSettingsSchema.parse(request.body), request.id)));
}
