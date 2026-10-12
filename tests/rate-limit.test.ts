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

// Production sets TRUST_PROXY=uniquelocal (docker-compose.prod.yml): `app` publishes no port of its own, so only
// Caddy (reached over the private Docker bridge network) can ever be the direct peer. Caddy appends the real
// client address to X-Forwarded-For rather than replacing it — a spoofed prefix only matters if Fastify is naive
// enough to trust the whole chain, which `trustProxy: true` did (audit, 12 Okt 2026: this defeated every per-IP
// rate limit for a single attacker machine by rotating a fake X-Forwarded-For value on each request).
describe.skipIf(!databaseUrl)('TRUST_PROXY=uniquelocal only trusts the private-network hop, so a spoofed X-Forwarded-For prefix cannot evade per-IP rate limiting', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-rate-limit-proxy-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp({ ...testConfig(databaseUrl!, storageDir, 3094), nodeEnv: 'development', trustProxy: 'uniquelocal' });
  });
  afterAll(async () => { await app.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('resolves request.ip to the real (Caddy-appended) address, not a client-spoofed X-Forwarded-For prefix, so both still share one rate-limit bucket', async () => {
    // remoteAddress 172.20.0.5 simulates Caddy's own address on the Docker bridge network (private, trusted).
    // Each request claims a DIFFERENT fake first hop but the SAME real trailing IP, exactly as Caddy would
    // produce for one real attacker machine that rotates X-Forwarded-For per request to dodge rate limiting.
    let limited = 0;
    for (let index = 0; index < 130; index += 1) {
      const res = await app.inject({
        url: '/api/v1/auth/capabilities', remoteAddress: '172.20.0.5',
        headers: { 'x-forwarded-for': `1.2.3.${index % 255}, 203.0.113.9` },
      });
      if (res.statusCode === 429) limited += 1;
    }
    expect(limited).toBeGreaterThan(0);
  });

  it('still rate-limits a direct, unspoofed request from inside the trusted range on its own real address', async () => {
    let limited = 0;
    for (let index = 0; index < 130; index += 1) {
      if ((await app.inject({ url: '/api/v1/auth/capabilities', remoteAddress: '172.20.0.5', headers: { 'x-forwarded-for': '203.0.113.77' } })).statusCode === 429) limited += 1;
    }
    expect(limited).toBeGreaterThan(0);
  });
});
