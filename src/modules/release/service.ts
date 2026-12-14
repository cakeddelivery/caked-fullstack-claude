import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import type { Database } from '../../db/client.js';
import { AppError } from '../../shared/errors.js';
import { writeAudit } from '../../shared/audit.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';
import { emit, keys } from '../realtime/hub.js';
import { buildReleaseSnapshot, type GhJob, type GhPull, type GhRun, type GhRunner, type RawRelease, type ReleaseSnapshot } from './snapshot.js';

type Env = Record<string, string | undefined>;
export type ReleaseOptions = { db: Database; env?: Env; fetcher?: typeof fetch };
export type ReleaseView = { configured: false; message: string } | ({ configured: true } & ReleaseSnapshot);

const API = 'https://api.github.com';
const CACHE_MS = 8_000;
const WATCH_MS = 10_000;
/** The page counts as "being watched" for this long after its last request; the background check stops after that. */
const WATCH_IDLE_MS = 90_000;
const SHA = /^[0-9a-f]{40}$/;

export function createRelease(options: ReleaseOptions) {
  const { db } = options;
  const env = options.env ?? process.env;
  const token = env.RELEASE_GITHUB_TOKEN?.trim() || '';
  const repo = env.RELEASE_GITHUB_REPO?.trim() || 'cakeddelivery/caked-fullstack-claude';
  const doFetch = options.fetcher ?? fetch;

  async function github<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T | null> {
    const response = await doFetch(API + '/repos/' + repo + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'cak-ed-pantau-rilis', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 204) return null;
    if (!response.ok) throw new AppError(response.status === 401 || response.status === 403 ? 502 : 502, response.status === 401 || response.status === 403 ? 'GITHUB_DENIED' : 'GITHUB_ERROR', response.status === 401 ? 'Token GitHub tidak berlaku. Buat token baru lalu pasang di server.' : response.status === 403 || response.status === 404 ? 'Token GitHub belum punya izin untuk ini (' + response.status + ').' : 'GitHub tidak bisa dihubungi (' + response.status + ').');
    return (await response.json()) as T;
  }

  async function load(): Promise<RawRelease> {
    // The newest runs of every workflow show what is happening now; the deploy workflows and PR CI are read on their own
    // because 40 runs can be only a few hours of CI, and the last production deploy may be days old.
    const [runsBody, stagingBody, prodBody, prCiBody, pullsBody, mainBody] = await Promise.all([
      github<{ workflow_runs: GhRun[] }>('GET', '/actions/runs?per_page=40'),
      github<{ workflow_runs: GhRun[] }>('GET', '/actions/workflows/staging.yml/runs?per_page=30'),
      github<{ workflow_runs: GhRun[] }>('GET', '/actions/workflows/production.yml/runs?per_page=10'),
      github<{ workflow_runs: GhRun[] }>('GET', '/actions/workflows/ci.yml/runs?event=pull_request&per_page=50'),
      github<GhPull[]>('GET', '/pulls?state=open&per_page=30'),
      github<{ sha: string; commit: { message: string } }>('GET', '/commits/main'),
    ]);
    const byId = new Map<number, GhRun>();
    for (const run of [...(runsBody?.workflow_runs ?? []), ...(stagingBody?.workflow_runs ?? []), ...(prodBody?.workflow_runs ?? []), ...(prCiBody?.workflow_runs ?? [])]) byId.set(run.id, run);
    let runs = [...byId.values()];
    const main = mainBody ? { sha: mainBody.sha, title: mainBody.commit.message.split('\n')[0]!.replace(/\s*\(#\d+\)\s*$/, '') } : null;
    const live = runs.filter((run) => run.status === 'in_progress').slice(0, 2);
    // GitHub keeps a run "queued" while any of its jobs waits, even when another of its jobs is already on the runner
    // (CI: verify running, browser waiting). With nothing in progress, look inside the oldest queued runs.
    const queuedRuns = live.length ? [] : runs.filter((run) => run.status === 'queued' || run.status === 'waiting' || run.status === 'pending').sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(0, 3);
    const lastFailedStaging = runs.find((run) => run.path.endsWith('/staging.yml') && run.status === 'completed' && run.conclusion === 'failure');
    const wanted = [...live, ...queuedRuns, ...(lastFailedStaging ? [lastFailedStaging] : [])];
    const jobsByRun: Record<number, GhJob[]> = {};
    await Promise.all(wanted.map(async (run) => { try { jobsByRun[run.id] = (await github<{ jobs: GhJob[] }>('GET', '/actions/runs/' + run.id + '/jobs?per_page=20'))?.jobs ?? []; } catch { jobsByRun[run.id] = []; } }));
    for (const run of queuedRuns) if ((jobsByRun[run.id] ?? []).some((job) => job.status === 'in_progress')) byId.set(run.id, { ...run, status: 'in_progress' });
    runs = [...byId.values()];
    const lastProd = runs.find((run) => run.path.endsWith('/production.yml') && run.status === 'completed' && run.conclusion === 'success');
    const prodSha = lastProd ? (/[0-9a-f]{40}/.exec(lastProd.display_title)?.[0] ?? lastProd.head_sha) : null;
    let pendingMessages: string[] | null = null;
    if (prodSha && main) {
      if (prodSha === main.sha) pendingMessages = [];
      else { try { pendingMessages = ((await github<{ commits: { commit: { message: string } }[] }>('GET', '/compare/' + prodSha + '...' + main.sha))?.commits ?? []).map((item) => item.commit.message); } catch { pendingMessages = null; } }
    }
    let runners: GhRunner[] | null = null;
    try { runners = (await github<{ runners: GhRunner[] }>('GET', '/actions/runners'))?.runners ?? null; } catch { runners = null; }
    return { runs, jobsByRun, pulls: pullsBody ?? [], main, pendingMessages, runners };
  }

  let entry: { at: number; value: ReleaseSnapshot } | null = null;
  let lastView = 0;
  let timer: NodeJS.Timeout | null = null;
  let lastHash = '';
  const signature = (snapshot: ReleaseSnapshot): string => createHash('sha1').update(JSON.stringify({ ...snapshot, generated_at: 0, working: snapshot.working ? { ...snapshot.working, percent: 0, started_at: snapshot.working.started_at } : null })).digest('hex');

  async function refresh(force = false): Promise<ReleaseSnapshot> {
    if (!force && entry && Date.now() - entry.at < CACHE_MS) return entry.value;
    const value = buildReleaseSnapshot(await load());
    entry = { at: Date.now(), value };
    return value;
  }

  /** While somebody has the page open, check GitHub every few seconds and tell the open screens as soon as something changed. */
  function watch(): void {
    lastView = Date.now();
    if (timer) return;
    timer = setInterval(() => {
      if (Date.now() - lastView > WATCH_IDLE_MS) { if (timer) clearInterval(timer); timer = null; return; }
      void refresh(true).then((value) => { const hash = signature(value); if (lastHash && hash !== lastHash) emit('release', [keys.staff]); lastHash = hash; }).catch(() => undefined);
    }, WATCH_MS);
    timer.unref();
  }

  async function requireOwner(principal: Principal, elevated = false) { return authorize(db, principal.userId, principal.sessionId, 'owner.users.manage', elevated); }

  return {
    async view(principal: Principal): Promise<ReleaseView> {
      await requireOwner(principal);
      if (!token) return { configured: false, message: 'Token GitHub belum dipasang di server. Pasang RELEASE_GITHUB_TOKEN (lihat panduan di docs/PANTAU_RILIS.md).' };
      watch();
      const value = await refresh();
      lastHash = signature(value);
      return { configured: true, ...value };
    },
    /** Deploys the current head of main to production. Only offered when that exact commit already succeeded on staging. */
    async deployProduction(principal: Principal, requestId: string): Promise<{ sha: string }> {
      const actor = await requireOwner(principal, true);
      if (!token) throw new AppError(409, 'RELEASE_NOT_CONFIGURED', 'Token GitHub belum dipasang.');
      const snapshot = await refresh(true);
      const check = snapshot.actions.deploy_production;
      if (!check.available || !check.sha || !SHA.test(check.sha)) throw new AppError(409, 'DEPLOY_NOT_ALLOWED', check.reason ?? 'Belum bisa dipasang ke aplikasi asli.');
      await github('POST', '/actions/workflows/production.yml/dispatches', { ref: 'main', inputs: { commit_sha: check.sha } });
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'release.production_deploy_requested', entityType: 'release', entityId: null, after: { sha: check.sha, pending: snapshot.pending.numbers } });
      entry = null;
      setTimeout(() => emit('release', [keys.staff]), 3_000).unref();
      return { sha: check.sha };
    },
    async retryStaging(principal: Principal, requestId: string): Promise<{ sha: string }> {
      const actor = await requireOwner(principal, true);
      if (!token) throw new AppError(409, 'RELEASE_NOT_CONFIGURED', 'Token GitHub belum dipasang.');
      const snapshot = await refresh(true);
      const check = snapshot.actions.retry_staging;
      if (!check.available || !check.sha || !SHA.test(check.sha)) throw new AppError(409, 'RETRY_NOT_ALLOWED', check.reason ?? 'Tidak perlu dicoba ulang.');
      await github('POST', '/actions/workflows/staging.yml/dispatches', { ref: 'main', inputs: { commit_sha: check.sha } });
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'release.staging_retry_requested', entityType: 'release', entityId: null, after: { sha: check.sha } });
      entry = null;
      setTimeout(() => emit('release', [keys.staff]), 3_000).unref();
      return { sha: check.sha };
    },
    stop(): void { if (timer) clearInterval(timer); timer = null; },
  };
}
export type Release = ReturnType<typeof createRelease>;

export function registerReleaseRoutes(app: FastifyInstance, release: Release, authenticate: (request: FastifyRequest) => Promise<Principal>): void {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/admin/release', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request) => envelope(request, await release.view(await authenticate(request))));
  app.post('/api/v1/admin/release/deploy-production', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request) => envelope(request, await release.deployProduction(await authenticate(request), request.id)));
  app.post('/api/v1/admin/release/retry-staging', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request) => envelope(request, await release.retryStaging(await authenticate(request), request.id)));
  app.addHook('onClose', async () => { release.stop(); });
}
