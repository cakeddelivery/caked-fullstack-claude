import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { appSettings } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

export const MIN_ON_BID_BALANCE_KEY = 'min_on_bid_balance';
/** Cak Ed, 4 Nov 2026: the saldo a driver needs to go ON BID is an admin setting; this is its default. */
export const DEFAULT_MIN_ON_BID_BALANCE = 8_500;

/** Minimum saldo (Rp) for ON BID / absen masuk. A saldo below this blocks work; a saldo equal to it is allowed. */
export async function minOnBidBalance(db: Database | Transaction): Promise<number> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, MIN_ON_BID_BALANCE_KEY));
  const value = row?.value;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : DEFAULT_MIN_ON_BID_BALANCE;
}

const schema = z.object({ amount: z.number().int().min(0).max(10_000_000) }).strict();

export function registerMinBalanceSettings(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>) {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/admin/settings/min-on-bid-balance', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage');
    return envelope(request, { amount: await minOnBidBalance(db), default_amount: DEFAULT_MIN_ON_BID_BALANCE });
  });
  app.put('/api/v1/admin/settings/min-on-bid-balance', async (request) => {
    const principal = await authenticate(request);
    const actor = await authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', true);
    const input = schema.parse(request.body);
    const before = await minOnBidBalance(db);
    await db.transaction(async (tx) => {
      await tx.insert(appSettings).values({ key: MIN_ON_BID_BALANCE_KEY, value: input.amount, updatedBy: actor.user.id })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: input.amount, updatedBy: actor.user.id, updatedAt: new Date() } });
      await writeAudit(tx, { actorId: actor.user.id, action: 'MIN_ON_BID_BALANCE_UPDATED', entityType: 'app_setting', entityId: null, correlationId: request.id, before: { amount: before }, after: { amount: input.amount }, metadata: { setting_key: MIN_ON_BID_BALANCE_KEY } });
    });
    return envelope(request, { amount: input.amount, default_amount: DEFAULT_MIN_ON_BID_BALANCE });
  });
}
