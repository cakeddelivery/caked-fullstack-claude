import { afterAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { runAsLeader } from '../src/shared/leader.js';
import { createLifecycle } from '../src/shared/lifecycle.js';
import { prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const databaseUrl = requireTestDatabase();
const quiet = { info: () => undefined, error: () => undefined };

describe.skipIf(!databaseUrl)('rolling deploy', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-rolling-'));
  afterAll(() => rmSync(storageDir, { recursive: true, force: true }));

  it('turns /health/route off while draining, but keeps serving', async () => {
    const resources = createDatabase(databaseUrl!);
    await prepareDatabase(resources.db);
    const lifecycle = createLifecycle();
    const app = await buildApp(testConfig(databaseUrl!, storageDir, 3098), { lifecycle });
    // Caddy checks every second from several site blocks: far more than the per-address rate limit.
    for (let i = 0; i < 5; i += 1) expect((await app.inject('/health/route')).statusCode).toBe(200);
    lifecycle.drain();
    expect((await app.inject('/health/route')).statusCode).toBe(503);
    expect((await app.inject('/health/live')).statusCode).toBe(200);
    await app.close();
    await resources.client.end();
  });

  it('runs the background jobs in one process only, and hands them over', async () => {
    const started: string[] = [];
    const stopped: string[] = [];
    const job = (name: string) => () => { started.push(name); return () => { stopped.push(name); }; };
    const stopOld = runAsLeader(databaseUrl!, job('old'), quiet, 50);
    await vi.waitFor(() => expect(started).toEqual(['old']));
    const stopNew = runAsLeader(databaseUrl!, job('new'), quiet, 50);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(started).toEqual(['old']);
    await stopOld();
    await vi.waitFor(() => expect(started).toEqual(['old', 'new']));
    await stopNew();
    expect(stopped).toEqual(['old', 'new']);
  });
});
