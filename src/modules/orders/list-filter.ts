import { and, eq, gte, ilike, lt, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { drivers, orders, serviceTypes, users } from '../../db/schema.js';

/**
 * Filter daftar order (Cak Ed, 22 Nov 2026, poin 11): tanggal (WIB, by the day the order was made), layanan and driver, the same on the
 * admin portal, the driver app and the merchant portal. `driver_q` matches the driver's name, Stay name or code.
 */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const orderFilterFields = {
  date_from: day.optional(), date_to: day.optional(), service_code: z.string().regex(/^ED_[A-Z]{2,10}$/).optional(), driver_q: z.string().trim().min(1).max(60).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
};
export type OrderFilter = { date_from?: string | undefined; date_to?: string | undefined; service_code?: string | undefined; driver_q?: string | undefined };

/**
 * Validasi Region (audit 22 Des 2026), admin portal only: SESUAI = the driver was seen in the region at every place, DIGANTI = the driver replaced a
 * region, BERBEDA = a position outside the region still stands, BELUM = a place without a clear result (not reached yet, no GPS, not on the map).
 */
export const REGION_FILTERS = ['SESUAI', 'DIGANTI', 'BERBEDA', 'BELUM'] as const;
export type RegionFilter = (typeof REGION_FILTERS)[number];

export function regionFilterSql(filter: RegionFilter | undefined): SQL | undefined {
  if (!filter) return undefined;
  // One check per place: every outlet, and the destination except on Ed-Random, whose one place is the first.
  const count = (where: SQL): SQL => sql`(select count(*) from jsonb_each(case when jsonb_typeof(${orders.destinationSnapshot}->'region_checks') = 'object' then ${orders.destinationSnapshot}->'region_checks' else '{}'::jsonb end) as c(place, value) where ${where})`;
  const places = sql`(1 + case when jsonb_typeof(${orders.pickupSnapshot}->'additional') = 'array' then jsonb_array_length(${orders.pickupSnapshot}->'additional') else 0 end + case when ${orders.pricingSnapshot}->'service'->>'code' = 'ED_RANDOM' then 0 else 1 end)`;
  const replaced = sql`jsonb_typeof(c.value->'repriced') = 'object'`;
  if (filter === 'DIGANTI') return sql`${count(replaced)} > 0`;
  if (filter === 'BERBEDA') return sql`${count(sql`c.value->>'result' = 'BERBEDA' and not coalesce(${replaced}, false)`)} > 0`;
  if (filter === 'SESUAI') return sql`${count(sql`c.value->>'result' = 'SESUAI' and not coalesce(${replaced}, false)`)} >= ${places}`;
  return sql`${count(sql`c.value->>'result' in ('SESUAI', 'BERBEDA')`)} < ${places}`;
}

const nextDay = (date: string): Date => new Date(new Date(date + 'T00:00:00+07:00').getTime() + 86_400_000);

export function orderFilterSql(filter: OrderFilter): SQL | undefined {
  const term = filter.driver_q ? '%' + filter.driver_q.replace(/[%_\\]/g, '\\$&') + '%' : null;
  return and(
    filter.date_from ? gte(orders.createdAt, new Date(filter.date_from + 'T00:00:00+07:00')) : undefined,
    filter.date_to ? lt(orders.createdAt, nextDay(filter.date_to)) : undefined,
    filter.service_code ? eq(orders.serviceTypeId, sql`(select ${serviceTypes.id} from ${serviceTypes} where ${serviceTypes.code} = ${filter.service_code})`) : undefined,
    term ? sql`exists (select 1 from ${drivers} join ${users} on ${users.id} = ${drivers.userId} where ${drivers.id} in (${orders.assignedDriverId}, ${orders.boncenganDriverId}) and (${or(ilike(users.displayName, term), ilike(drivers.driverCode, term), ilike(drivers.username, term))}))` : undefined,
  );
}
