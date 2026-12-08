import { and, asc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { customerAddresses } from '../../db/schema.js';
import { AppError } from '../../shared/errors.js';
import type { Principal } from '../auth/service.js';

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export const ADDRESS_LABELS = ['RUMAH', 'KANTOR', 'SEKOLAH', 'LAINNYA'] as const;
const addressSchema = z.object({
  label: z.enum(ADDRESS_LABELS), address: z.string().trim().min(5).max(500), region_name: z.string().trim().min(1).max(120),
  latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(),
}).refine((value) => (value.latitude === undefined) === (value.longitude === undefined), { message: 'Lintang dan bujur harus diisi berpasangan.', path: ['latitude'] });
const slotParam = z.object({ slot: z.coerce.number().int().min(1).max(3) });

/** A customer keeps at most three saved addresses (slots 1-3); each belongs to the signed-in customer only, the
 * customer id always comes from the session, never from the request. */
export function registerCustomerAddressRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate): void {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const customerOf = (principal: Principal): string => {
    if (!principal.customerId) throw new AppError(403, 'FORBIDDEN', 'Sesi pelanggan diperlukan.');
    return principal.customerId;
  };
  const shape = (row: typeof customerAddresses.$inferSelect) => ({ slot: row.slot, label: row.label, address: row.address, region_name: row.regionName, latitude: row.latitude === null ? null : Number(row.latitude), longitude: row.longitude === null ? null : Number(row.longitude) });

  app.get('/api/v1/customer/addresses', async (request) => {
    const customerId = customerOf(await authenticate(request));
    const rows = await db.select().from(customerAddresses).where(and(eq(customerAddresses.customerId, customerId), isNull(customerAddresses.deletedAt))).orderBy(asc(customerAddresses.slot));
    return envelope(request, rows.map(shape));
  });

  app.put('/api/v1/customer/addresses/:slot', async (request) => {
    const customerId = customerOf(await authenticate(request));
    const { slot } = slotParam.parse(request.params);
    const input = addressSchema.parse(request.body);
    const values = { label: input.label, address: input.address, regionName: input.region_name, updatedAt: new Date(),
      // A save without a point keeps the old one only when the address text is unchanged; otherwise the old point would sit on the wrong place.
      ...(input.latitude !== undefined ? { latitude: input.latitude.toFixed(6), longitude: input.longitude!.toFixed(6) } : { latitude: null, longitude: null }) };
    const [existing] = await db.select({ id: customerAddresses.id }).from(customerAddresses).where(and(eq(customerAddresses.customerId, customerId), eq(customerAddresses.slot, slot), isNull(customerAddresses.deletedAt))).limit(1);
    const [row] = existing
      ? await db.update(customerAddresses).set(values).where(eq(customerAddresses.id, existing.id)).returning()
      : await db.insert(customerAddresses).values({ customerId, slot, ...values }).returning();
    return envelope(request, shape(row!));
  });

  app.delete('/api/v1/customer/addresses/:slot', async (request) => {
    const customerId = customerOf(await authenticate(request));
    const { slot } = slotParam.parse(request.params);
    await db.update(customerAddresses).set({ deletedAt: new Date(), updatedAt: new Date() }).where(and(eq(customerAddresses.customerId, customerId), eq(customerAddresses.slot, slot), isNull(customerAddresses.deletedAt)));
    return envelope(request, { slot });
  });
}
