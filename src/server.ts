import { buildApp } from './app.js';
import { loadConfig } from './config/env.js';
import { createDatabase } from './db/client.js';
import { startDailyCloseScheduler } from './modules/finance/daily-close.js';

async function main() {
  const config = loadConfig();
  const app = await buildApp(config);
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await app.close();
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
  await app.listen({ host: config.host, port: config.port });
  const database = createDatabase(config.databaseUrl);
  const stopScheduler = startDailyCloseScheduler(database.db, app.log);
  app.addHook('onClose', async () => { stopScheduler(); await database.client.end({ timeout: 5 }); });
  console.info(`Cak Ed Auth: http://${config.host}:${config.port}`);
}

main().catch(() => {
  console.error('Startup failed. Check environment configuration and database readiness.');
  process.exitCode = 1;
});
