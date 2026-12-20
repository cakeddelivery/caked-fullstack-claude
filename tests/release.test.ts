import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { createRelease } from '../src/modules/release/service.js';
import { buildReleaseSnapshot, deployedSha, pullNumbersFrom, type GhRun, type RawRelease } from '../src/modules/release/snapshot.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig } from './helpers.js';

const sha = (char: string): string => char.repeat(40);
let nextId = 1;
const run = (path: string, patch: Partial<GhRun>): GhRun => ({ id: nextId++, name: path, path: '.github/workflows/' + path, status: 'completed', conclusion: 'success', head_sha: sha('a'), head_branch: 'main', event: 'push', display_title: 'x', created_at: '2026-12-14T12:00:00Z', run_started_at: '2026-12-14T12:00:00Z', updated_at: '2026-12-14T12:10:00Z', html_url: 'https://example.test/run', ...patch });
const empty = (patch: Partial<RawRelease>): RawRelease => ({ runs: [], jobsByRun: {}, pulls: [], main: null, pendingMessages: null, runners: null, ...patch });
const NOW = Date.parse('2026-12-14T13:20:00Z');

describe('Pantau Rilis: snapshot', () => {
  it('reads the deployed commit from the run title, not from head_sha', () => {
    expect(deployedSha(run('staging.yml', { head_sha: sha('1'), display_title: 'Deploy staging ' + sha('2') }))).toBe(sha('2'));
    expect(deployedSha(run('ci.yml', { head_sha: sha('1'), display_title: 'Perbaiki (#388)' }))).toBe(sha('1'));
  });
  it('lists the pull request numbers a production deploy would ship', () => {
    expect(pullNumbersFrom(['Perbaiki CSS (#388)\n\nbody (#999)', 'Label drawer (#385)', 'Tanpa nomor', 'Gabung (#385)'])).toEqual([385, 388]);
  });
  it('shows what is running now with step progress and ignores skipped runs', () => {
    const ci = run('ci.yml', { status: 'in_progress', conclusion: null, event: 'pull_request', display_title: 'Staging: cek outbox', pull_requests: [{ number: 393 }], created_at: '2026-12-14T13:14:00Z', run_started_at: '2026-12-14T13:14:00Z' });
    const skipped = run('staging.yml', { conclusion: 'skipped', created_at: '2026-12-14T13:00:00Z' });
    const snapshot = buildReleaseSnapshot(empty({ runs: [skipped, ci], jobsByRun: { [ci.id]: [{ name: 'verify', status: 'in_progress', conclusion: null, steps: [
      { name: 'Set up job', status: 'completed', conclusion: 'success', number: 1 }, { name: 'Checkout', status: 'completed', conclusion: 'success', number: 2 }, { name: 'Lint', status: 'completed', conclusion: 'success', number: 3 }, { name: 'Test', status: 'in_progress', conclusion: null, number: 4 }, { name: 'Build application', status: 'queued', conclusion: null, number: 5 },
    ] }] } }), NOW);
    expect(snapshot.working).toMatchObject({ kind: 'ci', pr_number: 393, step_done: 2, step_total: 4, step_name: 'Tes otomatis', percent: 50 });
    expect(snapshot.events.map((event) => event.text)).toEqual(['Tes perubahan #393 sedang berjalan']);
  });
  it('allows Deploy Production only when staging runs the newest main commit and production is behind', () => {
    const main = { sha: sha('b'), title: 'Perbaiki login' };
    const stagingOk = run('staging.yml', { display_title: 'Deploy staging ' + sha('b'), created_at: '2026-12-14T12:30:00Z', updated_at: '2026-12-14T12:40:00Z' });
    const prodOld = run('production.yml', { display_title: 'Deploy production ' + sha('a'), created_at: '2026-12-13T07:00:00Z', updated_at: '2026-12-13T07:09:00Z' });
    const ready = buildReleaseSnapshot(empty({ runs: [stagingOk, prodOld], main, pendingMessages: ['Satu (#385)', 'Dua (#388)'] }), NOW);
    expect(ready.actions.deploy_production).toEqual({ available: true, reason: null, sha: sha('b') });
    expect(ready.pending).toEqual({ numbers: [385, 388], count: 2 });
    expect(ready.staging).toMatchObject({ state: 'ok', is_main: true });

    const behind = buildReleaseSnapshot(empty({ runs: [run('staging.yml', { display_title: 'Deploy staging ' + sha('c') }), prodOld], main, pendingMessages: ['Satu (#385)'] }), NOW);
    expect(behind.actions.deploy_production).toMatchObject({ available: false, reason: 'Staging belum memakai versi terbaru.' });

    const upToDate = buildReleaseSnapshot(empty({ runs: [stagingOk, run('production.yml', { display_title: 'Deploy production ' + sha('b') })], main, pendingMessages: [] }), NOW);
    expect(upToDate.actions.deploy_production.available).toBe(false);
    expect(upToDate.pending.count).toBe(0);

    const deploying = buildReleaseSnapshot(empty({ runs: [stagingOk, prodOld, run('production.yml', { status: 'in_progress', conclusion: null, display_title: 'Deploy production ' + sha('b'), created_at: '2026-12-14T13:10:00Z' })], main, pendingMessages: ['Satu (#385)'] }), NOW);
    expect(deploying.actions.deploy_production).toMatchObject({ available: false, reason: 'Pemasangan ke aplikasi asli sedang berjalan.' });
  });
  it('offers a retry when the latest staging deploy failed and names the failing step', () => {
    const failed = run('staging.yml', { conclusion: 'failure', display_title: 'Deploy staging ' + sha('b'), created_at: '2026-12-14T12:49:00Z' });
    const mainCi = run('ci.yml', { head_sha: sha('b'), created_at: '2026-12-14T12:30:00Z' });
    const jobs = { [failed.id]: [{ name: 'deploy', status: 'completed', conclusion: 'failure', steps: [{ name: 'Verify staging health', status: 'completed', conclusion: 'failure', number: 5 }] }] };
    const snapshot = buildReleaseSnapshot(empty({ runs: [failed, mainCi], jobsByRun: jobs, main: { sha: sha('b'), title: 't' } }), NOW);
    expect(snapshot.staging).toMatchObject({ state: 'failed', failed_step: 'Verify staging health' });
    expect(snapshot.actions.retry_staging).toMatchObject({ available: true, sha: sha('b') });
    // Not while the newest main commit is still being tested (its image does not exist yet), and not when staging did not fail.
    const newer = run('ci.yml', { head_sha: sha('c'), status: 'in_progress', conclusion: null, created_at: '2026-12-14T13:00:00Z' });
    expect(buildReleaseSnapshot(empty({ runs: [failed, mainCi, newer], jobsByRun: jobs, main: { sha: sha('c'), title: 't' } }), NOW).actions.retry_staging).toMatchObject({ available: false, reason: 'Masih ada proses yang berjalan untuk versi terbaru.' });
    expect(buildReleaseSnapshot(empty({ runs: [run('staging.yml', { display_title: 'Deploy staging ' + sha('a') }), mainCi], main: { sha: sha('b'), title: 't' } }), NOW).actions.retry_staging.available).toBe(false);
  });
  it('says the runner is stuck when work waits and nothing ran for 10 minutes', () => {
    const done = run('ci.yml', { updated_at: '2026-12-14T13:05:00Z', created_at: '2026-12-14T12:55:00Z' });
    const waiting = run('ci.yml', { status: 'queued', conclusion: null, created_at: '2026-12-14T13:02:00Z' });
    expect(buildReleaseSnapshot(empty({ runs: [done, waiting] }), NOW).stalled_minutes).toBe(15);
    expect(buildReleaseSnapshot(empty({ runs: [done, waiting] }), Date.parse('2026-12-14T13:10:00Z')).stalled_minutes).toBeNull();
    expect(buildReleaseSnapshot(empty({ runs: [done] }), NOW).stalled_minutes).toBeNull();
    // A busy runner is never stuck, whatever the run list says.
    expect(buildReleaseSnapshot(empty({ runs: [done, waiting], runners: [{ name: 'caked-vps', status: 'online', busy: true }] }), NOW).stalled_minutes).toBeNull();
  });
  it('sorts the queue: testing, queued, ready, broken, waiting', () => {
    const pulls = [1, 2, 3, 4, 5].map((number) => ({ number, title: 'PR ' + number, draft: number !== 2, head: { sha: sha(String(number)) } }));
    const pr = (number: number, patch: Partial<GhRun>): GhRun => run('ci.yml', { event: 'pull_request', head_sha: sha(String(number)), ...patch });
    const snapshot = buildReleaseSnapshot(empty({ pulls, runs: [pr(1, { conclusion: 'failure' }), pr(2, {}), pr(3, { status: 'in_progress', conclusion: null }), pr(5, { status: 'queued', conclusion: null })] }), NOW);
    expect(snapshot.queue.map((item) => [item.number, item.state])).toEqual([[3, 'testing'], [5, 'queued'], [2, 'ready'], [1, 'broken'], [4, 'waiting']]);
  });
});

const databaseUrl = requireTestDatabase();
describe.skipIf(!databaseUrl)('Pantau Rilis: Owner-only endpoint', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-release-'));
  const resources = createDatabase(databaseUrl!);
  const calls: { method: string; url: string; body: unknown }[] = [];
  const main = sha('b');
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : null });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (init?.method === 'POST') return new Response(null, { status: 204 });
    // GitHub keeps a CI run "queued" while its browser job waits, even though its verify job is already on the runner.
    if (url.includes('/actions/runs?')) return json({ workflow_runs: [run('ci.yml', { id: 9100, status: 'queued', conclusion: null, head_sha: sha('c'), display_title: 'Form staf (#386)', created_at: '2026-12-14T11:50:00Z', run_started_at: '2026-12-14T11:50:00Z' })] });
    if (url.includes('/actions/runs/9100/jobs')) return json({ jobs: [{ name: 'verify', status: 'in_progress', conclusion: null, started_at: '2026-12-14T12:05:00Z', steps: [{ name: 'Tests', status: 'in_progress', conclusion: null, number: 4 }] }, { name: 'browser', status: 'queued', conclusion: null, started_at: null }] });
    if (url.includes('/workflows/staging.yml/runs')) return json({ workflow_runs: [run('staging.yml', { id: 9001, display_title: 'Deploy staging ' + main })] });
    if (url.includes('/workflows/production.yml/runs')) return json({ workflow_runs: [run('production.yml', { id: 9002, display_title: 'Deploy production ' + sha('a') })] });
    if (url.includes('/workflows/ci.yml/runs')) return json({ workflow_runs: [] });
    if (url.includes('/pulls?')) return json([]);
    if (url.endsWith('/commits/main')) return json({ sha: main, commit: { message: 'Perbaiki login (#388)' } });
    if (url.includes('/compare/')) return json({ commits: [{ commit: { message: 'Perbaiki login (#388)' } }] });
    return json({ message: 'nope' }, 403);
  }) as typeof fetch;
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3097), { release: createRelease({ db: resources.db, env: { RELEASE_GITHUB_TOKEN: 'ghp_test' }, fetcher }) });
  });
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('is Owner-only', async () => {
    const ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Rilis');
    expect((await app.inject({ url: '/api/v1/admin/release', headers: authHeader(ops.token) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/release/deploy-production', headers: authHeader(ops.token) })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/v1/admin/release' })).statusCode).toBe(401);
  });
  it('shows the snapshot to the Owner and keeps the token away from the response', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Rilis');
    const response = await app.inject({ url: '/api/v1/admin/release', headers: authHeader(owner.token) });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({ configured: true, actions: { deploy_production: { available: true, sha: main } }, pending: { numbers: [388] } });
    expect(response.body).not.toContain('ghp_test');
    // The half-started CI run counts as running: no "runner stuck" warning, and the clock starts when its job reached the runner.
    expect(response.json().data).toMatchObject({ working: { run_id: 9100, pr_number: 386, started_at: '2026-12-14T12:05:00Z', step_name: 'Tes otomatis' }, stalled_minutes: null, waiting_runs: 0 });
    expect(calls.every((call) => call.method === 'GET')).toBe(true);
  });
  it('asks the Owner for extra verification before starting a deploy', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Deploy');
    const response = await app.inject({ method: 'POST', url: '/api/v1/admin/release/deploy-production', headers: authHeader(owner.token) });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('ELEVATION_REQUIRED');
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });
  it('starts the production deploy for the newest main commit when the Owner is verified', async () => {
    const owner = await createActor(resources.db, 'OWNER', 'Owner Deploy Ok', { type: 'GLOBAL' }, { elevated: true });
    const response = await app.inject({ method: 'POST', url: '/api/v1/admin/release/deploy-production', headers: authHeader(owner.token) });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({ sha: main });
    const post = calls.find((call) => call.method === 'POST');
    expect(post).toMatchObject({ url: expect.stringContaining('/actions/workflows/production.yml/dispatches'), body: { ref: 'main', inputs: { commit_sha: main } } });
  });
  it('says so when the token is not installed', async () => {
    const bare = await buildApp(testConfig(databaseUrl!, storageDir, 3096), { release: createRelease({ db: resources.db, env: {}, fetcher }) });
    const owner = await createActor(resources.db, 'OWNER', 'Owner Tanpa Token');
    const response = await bare.inject({ url: '/api/v1/admin/release', headers: authHeader(owner.token) });
    expect(response.json().data).toMatchObject({ configured: false });
    await bare.close();
  });
});
