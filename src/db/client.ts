import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from './schema.js';

export function createDatabase(databaseUrl: string, poolMax = 10) {
  const client = postgres(databaseUrl, { max: poolMax, connect_timeout: 3, idle_timeout: 20, connection: { statement_timeout: 10000 }, onnotice: () => undefined });
  return { db: drizzle(client, { schema }), client };
}
export type Database = ReturnType<typeof createDatabase>['db'];
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
