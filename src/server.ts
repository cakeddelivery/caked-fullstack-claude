import { buildApp } from './app.js';
import { createWebPushSender, disabledPushSender } from './adapters/push.js';
import { loadConfig } from './config/env.js';
import { createDatabase } from './db/client.js';
import { createMessagingSettings } from './modules/settings/messaging.js';
import { startDailyCloseScheduler } from './modules/finance/daily-close.js';
import { startWeeklyMerchantSettlementScheduler } from './modules/finance/merchant-settlement.js';
import { startWeeklyAttendanceScheduler } from './modules/finance/weekly-attendance.js';
import { parseRecipients, startDailyReportScheduler } from './modules/reports/daily-report.js';
import { startHealthAlertScheduler } from './modules/health/alert.js';
import { startMonitoringAlertScheduler } from './modules/monitoring/alerts.js';
import { createRequestMetrics } from './modules/monitoring/metrics.js';
import { createMonitoring } from './modules/monitoring/service.js';
import { startInterviewReminderScheduler } from './modules/drivers/interview.js';
import { startQualityScheduler } from './modules/ratings/scheduler.js';
import { createGameService, startGameScheduler } from './modules/game/service.js';
import { createMonthlyRewardService, startMonthlyRewardScheduler } from './modules/rewards/monthly.js';
import { startMaintenanceScheduler } from './modules/maintenance/scheduler.js';
import { startOutboxWorker } from './modules/notifications/outbox.js';
import { startDispatchWorker } from './modules/orders/dispatch.js';
import { startOutletSearchWorker } from './modules/orders/outlet-search.js';
import { createRainSatellite } from './modules/weather/rain-satellite.js';
import { captureError, initSentry } from './shared/sentry.js';
import { runAsLeader } from './shared/leader.js';
import { createLifecycle } from './shared/lifecycle.js';

async function main() {
  const config = loadConfig();
  initSentry(config);
  process.on('uncaughtException', (error) => { captureError(error); console.error('Uncaught exception:', error instanceof Error ? error.message : error); });
  process.on('unhandledRejection', (reason) => { captureError(reason); console.error('Unhandled rejection:', reason instanceof Error ? reason.message : reason); });
  const database = createDatabase(config.databaseUrl, config.dbPoolMax);
  const messaging = createMessagingSettings(database.db, config);
  // One reader for the whole process: orders and the Monitoring page share the pictures it downloaded.
  const rainSatellite = createRainSatellite();
  const monitoring = createMonitoring({ db: database.db, config, messaging, metrics: createRequestMetrics(), rainSatellite });
  const lifecycle = createLifecycle();
  const drainMs = Math.min(Math.max(Number(process.env.SHUTDOWN_DRAIN_MS) || 0, 0), 30_000);
  const app = await buildApp(config, { messaging, monitoring, rainSatellite, lifecycle });
  // Background jobs run inside this process, but only in one process at a time (rolling deploys run two side by side).
  const pushSender = config.push ? createWebPushSender(config.push) : disabledPushSender;
  const startJobs = () => {
    // The nightly close runs inside this process.
    const stopScheduler = startDailyCloseScheduler(database.db, app.log);
    const stopMerchantSettlement = startWeeklyMerchantSettlementScheduler(database.db, app.log);
    const stopWeeklyAttendance = startWeeklyAttendanceScheduler(database.db, app.log);
    const stopQuality = startQualityScheduler(database.db, app.log);
    // Daily report at 05.00 WIB: Owner and Finance get the full report, the operational team the operational one (Owner, 6 Okt 2026).
    const stopDailyReport = startDailyReportScheduler(database.db, [
      { scope: 'FULL', phones: parseRecipients(process.env.DAILY_REPORT_OWNER_WHATSAPP) },
      { scope: 'OPERATIONAL', phones: parseRecipients(process.env.DAILY_REPORT_OPS_WHATSAPP) },
    ], 'Cak Ed', app.log);
    // WhatsApp alert to the Owner when the readiness checks stay red. HEALTH_ALERT_WHATSAPP wins; otherwise the Owner's daily-report number is used.
    const stopHealthAlert = startHealthAlertScheduler(database.db, parseRecipients(process.env.HEALTH_ALERT_WHATSAPP ?? process.env.DAILY_REPORT_OWNER_WHATSAPP), app.log);
    // Monitoring page alerts (disk/RAM/backup age/SSL/Cloudflare/Fonnte and the 7-day renewal reminders) go to the same Owner number.
    const stopMonitoringAlert = startMonitoringAlertScheduler(database.db, parseRecipients(process.env.HEALTH_ALERT_WHATSAPP ?? process.env.DAILY_REPORT_OWNER_WHATSAPP), () => monitoring.snapshot(), app.log);
    const stopMaintenance = startMaintenanceScheduler(database.db, parseRecipients(process.env.HEALTH_ALERT_WHATSAPP ?? process.env.DAILY_REPORT_OWNER_WHATSAPP), app.log);
    const stopInterviewReminders = startInterviewReminderScheduler(database.db, app.log);
    const stopMonthlyReward = startMonthlyRewardScheduler(database.db, createMonthlyRewardService(database.db), app.log);
    const stopGame = startGameScheduler(database.db, createGameService(database.db), app.log);
    const stopOutbox = startOutboxWorker(database.db, () => messaging.sender(), pushSender, app.log);
    const stopDispatch = startDispatchWorker(database.db, app.log);
    const stopOutletSearch = startOutletSearchWorker(database.db, app.log);
    return () => { stopDispatch(); stopOutletSearch(); stopScheduler(); stopMerchantSettlement(); stopWeeklyAttendance(); stopQuality(); stopDailyReport(); stopHealthAlert(); stopMonitoringAlert(); stopMaintenance(); stopInterviewReminders(); stopMonthlyReward(); stopGame(); stopOutbox(); };
  };
  const stopJobs = runAsLeader(config.databaseUrl, startJobs, app.log);
  // Hooks must be registered before listen(), or Fastify refuses them.
  app.addHook('onClose', async () => { await stopJobs(); await database.client.end({ timeout: 5 }); });
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    // Rolling deploy (SHUTDOWN_DRAIN_MS > 0): hand over the background jobs, tell Caddy to stop sending new requests
    // (/health/route turns 503), keep answering for a moment, and only then close.
    lifecycle.drain();
    await stopJobs();
    if (drainMs > 0) await new Promise((resolve) => setTimeout(resolve, drainMs));
    await app.close();
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
  await app.listen({ host: config.host, port: config.port });
  console.info(`Cak Ed Auth: http://${config.host}:${config.port}`);
}

main().catch((error: unknown) => {
  // Never print the error object: it can carry connection strings. The code alone is enough to diagnose.
  const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : 'UNKNOWN';
  console.error(`Startup failed (${code}). Check environment configuration and database readiness.`);
  process.exitCode = 1;
});
