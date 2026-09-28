import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Global rate limit only counts real requests, not the script files of a page load', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-rate-limit-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    // The test environment uses a 2000/min ceiling; any other environment uses the production budget of 100/min.
    app = await buildApp({ ...testConfig(databaseUrl!, storageDir, 3093), nodeEnv: 'development' });
  });
  afterAll(async () => { await app.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('serves 250 static files from one address in a minute without a 429, while the API still limits at 100', async () => {
    const statuses = new Set<number>();
    for (let index = 0; index < 250; index += 1) {
      const path = index % 2 ? '/manifest.webmanifest' : '/icons/icon-192.png';
      statuses.add((await app.inject({ url: path, remoteAddress: '10.9.9.9' })).statusCode);
    }
    expect([...statuses]).toEqual([200]);

    let limited = 0;
    for (let index = 0; index < 130; index += 1) {
      if ((await app.inject({ url: '/api/v1/auth/capabilities', remoteAddress: '10.9.9.10' })).statusCode === 429) limited += 1;
    }
    expect(limited).toBeGreaterThan(0);
  });
});
