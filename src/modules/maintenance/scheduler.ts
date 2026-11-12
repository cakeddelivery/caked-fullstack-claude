import type { Database } from '../../db/client.js';
import { writeAudit } from '../../shared/audit.js';
import { businessDate, jakartaHourMinute } from '../../shared/time.js';
import { sendDocumentExpiryReminders } from '../drivers/document-expiry.js';
import { sendScheduledOrderReminders } from '../orders/scheduled.js';
import { enqueueMessage } from '../notifications/outbox.js';
import { balanceAuditMessage, findBalanceMismatches } from './balance-audit.js';
import { purgeOldData } from './retention.js';

type Log = { info: (message: string) => void; error: (message: string) => void };

/**
 * Nightly housekeeping at 02:00 WIB: balance reconciliation first (WhatsApp to the Owner on any difference), then old-data cleanup.
 * Both are safe to repeat, so a restart inside the hour at worst runs them twice.
 */
export function startMaintenanceScheduler(db: Database, alertPhones: string[], log: Log): () => void {
  let busy = false;
  let lastDate = '';
  const tick = async () => {
    if (busy) return;
    const now = new Date();
    // Every tick (5 minutes): reminders for orders whose jadwal jemput is close. Separate from the nightly work below.
    try { await sendScheduledOrderReminders(db, now); } catch (error) { log.error('Scheduled order reminders failed: ' + (error instanceof Error ? error.message : 'unknown')); }
    const date = businessDate(now);
    if (jakartaHourMinute(now)[0] !== 2 || lastDate === date) return;
    busy = true;
    lastDate = date;
    try {
      const mismatches = await findBalanceMismatches(db);
      if (mismatches.length) {
        log.error('Balance audit found ' + mismatches.length + ' mismatch(es).');
        await writeAudit(db, { correlationId: 'balance-audit-' + date, actorId: null, action: 'maintenance.balance_mismatch', entityType: 'system', entityId: null, after: { count: mismatches.length, items: mismatches.slice(0, 50) } });
        for (const phone of alertPhones) await enqueueMessage(db, { kind: 'BALANCE_AUDIT', recipient: phone, body: balanceAuditMessage(mismatches), dedupeKey: 'balance-audit:' + date + ':' + phone, entityType: 'system', ttlHours: 12 });
      } else log.info('Balance audit clean.');
      try { log.info('Driver document reminders: ' + JSON.stringify(await sendDocumentExpiryReminders(db, now))); } catch (error) { log.error('Driver document reminders failed: ' + (error instanceof Error ? error.message : 'unknown')); }
      log.info('Retention purge: ' + JSON.stringify(await purgeOldData(db, now)));
    } catch (error) {
      log.error('Nightly maintenance failed: ' + (error instanceof Error ? error.message : 'unknown'));
    } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), 5 * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
