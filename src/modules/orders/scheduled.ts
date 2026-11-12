import { and, asc, gte, inArray, isNotNull, lte } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { orders } from '../../db/schema.js';
import { driverBase, queueAdminNotice, queueDriverNotice } from '../notifications/triggers.js';

/** Pengingat order terjadwal (Cak Ed, 12 Nov 2026). Jadwal jemput sekarang hanya catatan, jadi tanpa pengingat order bisa terlewat. */
export const SCHEDULE_REMIND_BEFORE_MIN = 30;
/** Order yang jadwalnya sudah lewat kurang dari ini masih diingatkan (mis. aplikasi baru hidup kembali). */
export const SCHEDULE_REMIND_GRACE_MIN = 15;
const OPEN_BEFORE_PICKUP = ['WAITING_ADMIN', 'WAITING_DRIVER', 'ACCEPTED', 'ASSIGNED'] as const;

const jakartaTime = (value: Date): string => value.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false }).replace('.', ':');

/**
 * Looks at orders whose jadwal jemput is within the next 30 minutes and has not started yet: one reminder per order to the driver who holds it,
 * or one alert to Ops Admin when it still has no driver. Safe to run every few minutes; the outbox ignores a repeat of the same key.
 */
export async function sendScheduledOrderReminders(db: Database, now = new Date()): Promise<{ driver: number; admin: number }> {
  const from = new Date(now.getTime() - SCHEDULE_REMIND_GRACE_MIN * 60_000);
  const until = new Date(now.getTime() + SCHEDULE_REMIND_BEFORE_MIN * 60_000);
  const due = await db.select({ id: orders.id, code: orders.orderCode, driverId: orders.assignedDriverId, at: orders.scheduledPickupAt, pickup: orders.pickupSnapshot })
    .from(orders).where(and(isNotNull(orders.scheduledPickupAt), gte(orders.scheduledPickupAt, from), lte(orders.scheduledPickupAt, until), inArray(orders.status, [...OPEN_BEFORE_PICKUP])))
    .orderBy(asc(orders.scheduledPickupAt));
  let driver = 0;
  let admin = 0;
  for (const order of due) {
    const time = jakartaTime(order.at!);
    const address = ((order.pickup as { address?: string } | null)?.address ?? '-').slice(0, 80);
    if (order.driverId) {
      await queueDriverNotice(db, { driverId: order.driverId, template: 'DRIVER_SCHEDULED_PICKUP', dedupeKey: 'sched-driver:' + order.id, entityType: 'order', entityId: order.id,
        values: { kode_order: order.code, jam: time, alamat: address, link: driverBase() + '/#/order/' + order.id } });
      driver += 1;
    } else {
      await queueAdminNotice(db, { permission: 'orders.correct', template: 'ADMIN_SCHEDULED_ORDER_UNASSIGNED', pushTitle: 'Order Terjadwal Belum Ada Driver', pushBody: 'Order ' + order.code + ' dijemput jam ' + time + ' belum ada driver.',
        path: '/order?q=' + encodeURIComponent(order.code), dedupeKey: 'sched-admin:' + order.id, entityType: 'order', entityId: order.id, values: { kode_order: order.code, jam: time, alamat: address } });
      admin += 1;
    }
  }
  return { driver, admin };
}
