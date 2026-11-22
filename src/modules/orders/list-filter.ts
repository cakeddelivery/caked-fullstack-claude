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
