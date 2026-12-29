import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();

/** Every GET route of the app, read from Fastify's route tree: four characters of indentation per level, each line adds its piece to the path above it. */
function readRoutes(tree: string): string[] {
  const parents: string[] = [];
  return tree.split('\n').flatMap((line) => {
    const match = /^([│ ]*)[├└]── (.*?)(?: \(([A-Z, ]+)\))?$/.exec(line);
    if (!match) return [];
    const depth = match[1]!.length / 4;
    parents.length = depth;
    parents[depth] = (parents[depth - 1] ?? '') + match[2]!;
    return match[3]?.split(', ').includes('GET') ? [parents[depth]!] : [];
  });
}

/**
 * The PIN belongs to an action (Cak Ed, 22 Des 2026). A screen that loads, or refreshes itself in the background, must never raise the
 * question, so no read may answer ELEVATION_REQUIRED. The portal would otherwise open the PIN popup by itself.
 */
describe.skipIf(!databaseUrl)('Membuka halaman tidak pernah meminta PIN (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp({
      ...testConfig(databaseUrl!, '/tmp/step-up-reads-test', 3097),
      google: { clientId: 'client.apps.googleusercontent.com', clientSecret: 'shhh', redirectUri: 'http://localhost:3097/api/v1/auth/google/callback' },
    });
    await app.ready();
  });
  afterAll(async () => { await app.close(); await resources.client.end(); });

  it('answers every read of the Owner without a PIN; only linking a Google account asks for one', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner tanpa PIN');
    const routes = readRoutes(app.printRoutes({ commonPrefix: false })).filter((path) => path.startsWith('/api/v1/') && !path.endsWith('/stream'));
    expect(routes.length).toBeGreaterThan(200);
    const asking: string[] = [];
    let client = 0;
    for (const path of routes) {
      const url = path.replace(/:[A-Za-z_]+/g, () => randomUUID());
      const response = await app.inject({ url, headers: authHeader(owner.token), remoteAddress: `127.7.${Math.floor(++client / 250)}.${client % 250}` });
      if (response.headers['content-type']?.toString().includes('json') && response.json().error?.code === 'ELEVATION_REQUIRED') asking.push(path);
    }
    expect(asking).toEqual(['/api/v1/auth/google/link/start']);
  }, 60_000); // Calls every GET route one by one: about 11 s on the CI runner, too close to the 15 s default.
});
