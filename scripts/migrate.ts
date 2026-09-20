import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { createDatabase } from '../src/db/client.js';
import { loadConfig } from '../src/config/env.js';

const config = loadConfig();
const { db, client } = createDatabase(config.databaseUrl);
try {
  await migrate(db, { migrationsFolder: './migrations' });
  console.info('Database migrations applied.');
} finally {
  await client.end({ timeout: 5 });
}
