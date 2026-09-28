import { and, eq, isNull } from 'drizzle-orm';
import type { Transaction } from '../../db/client.js';
import { merchantBranches, merchants } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { normalizeName } from '../catalog/service.js';

function slugify(name: string): string {
  const base = name.trim().toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return base || 'merchant';
}

export type NewMerchantProfile = { name: string; merchant_type: 'FOOD' | 'SHOP'; area_id: string; address: string; contact_reference?: string | undefined };

/**
 * Creates the merchant row plus its automatic main branch (cabang is optional for Merchants, so one is made up front and
 * the owner can add products right away). Shared by the owner's own "create profile" call and by registration approval.
 */
export async function insertMerchantProfile(tx: Transaction, params: { ownerId: string; actorId: string; input: NewMerchantProfile; requestId: string; verified?: boolean }) {
  const { ownerId, actorId, input, requestId } = params;
  let slug = slugify(input.name);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = attempt === 0 ? slug : slug + '-' + (attempt + 1);
    const [existing] = await tx.select({ id: merchants.id }).from(merchants).where(and(eq(merchants.slug, candidate), isNull(merchants.deletedAt)));
    if (!existing) { slug = candidate; break; }
  }
  const [row] = await tx.insert(merchants).values({
    ownerId, name: input.name, nameNormalized: normalizeName(input.name), slug, merchantType: input.merchant_type,
    contactReference: input.contact_reference ?? null, areaId: input.area_id,
    ...(params.verified ? { verificationStatus: 'VERIFIED' } : {}),
  }).returning();
  const [branch] = await tx.insert(merchantBranches).values({ merchantId: row!.id, name: input.name, address: input.address }).returning();
  await writeAudit(tx, { correlationId: requestId, actorId, action: 'merchant.created', entityType: 'merchant', entityId: row!.id, after: { name: input.name, merchant_type: input.merchant_type } });
  await writeAudit(tx, { correlationId: requestId, actorId, action: 'merchant.branch.created', entityType: 'merchant_branch', entityId: branch!.id, after: { name: input.name, address: input.address }, metadata: { auto_created: true } });
  return row!;
}
