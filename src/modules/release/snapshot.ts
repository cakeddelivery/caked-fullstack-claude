/**
 * Pantau Rilis: turns the raw GitHub Actions / pull request data into one small, plain structure the Owner screen can show.
 * Everything here is pure (no network, no clock except the `now` argument) so it can be tested with fixtures.
 */
export type GhRun = {
  id: number; name: string; path: string; status: string; conclusion: string | null; head_sha: string; head_branch: string | null; event: string;
  display_title: string; created_at: string; run_started_at?: string | null; updated_at: string; html_url: string; pull_requests?: { number: number }[];
};
export type GhStep = { name: string; status: string; conclusion: string | null; number: number };
export type GhJob = { name: string; status: string; conclusion: string | null; started_at?: string | null; steps?: GhStep[] };
export type GhPull = { number: number; title: string; draft: boolean; head: { sha: string } };
export type GhRunner = { name: string; status: string; busy: boolean };
export type RawRelease = {
  runs: GhRun[];
  jobsByRun: Record<number, GhJob[]>;
  pulls: GhPull[];
  main: { sha: string; title: string } | null;
  /** Commit messages between the production commit and main (what the next production deploy would ship). */
  pendingMessages: string[] | null;
  runners: GhRunner[] | null;
};

export type RunKind = 'ci' | 'staging' | 'production' | 'other';
export type RunState = 'running' | 'queued' | 'ok' | 'failed' | 'skipped';
export type WorkingNow = { kind: RunKind; run_id: number; title: string; pr_number: number | null; sha: string; started_at: string; step_done: number; step_total: number; step_name: string | null; percent: number; avg_seconds: number | null; url: string };
export type QueueItem = { number: number; title: string; draft: boolean; state: 'testing' | 'queued' | 'ready' | 'waiting' | 'broken' };
export type EventItem = { at: string; tone: 'ok' | 'bad' | 'info' | 'neutral'; text: string };
export type ReleaseSnapshot = {
  generated_at: string;
  runner: { known: boolean; online: boolean | null; busy: boolean | null; name: string | null };
  working: WorkingNow | null;
  waiting_runs: number;
  /** Minutes the runner has done nothing while work is waiting (a dead or stuck runner); null when it is working or there is nothing to do. */
  stalled_minutes: number | null;
  staging: { sha: string | null; at: string | null; state: 'ok' | 'running' | 'failed' | 'none'; failed_step: string | null; is_main: boolean };
  production: { sha: string | null; at: string | null; state: 'ok' | 'running' | 'failed' | 'none' };
  main: { sha: string; title: string } | null;
  pending: { numbers: number[]; count: number };
  queue: QueueItem[];
  events: EventItem[];
  actions: { deploy_production: { available: boolean; reason: string | null; sha: string | null }; retry_staging: { available: boolean; reason: string | null; sha: string | null } };
};

const FULL_SHA = /[0-9a-f]{40}/;
export const kindOf = (run: GhRun): RunKind => run.path.endsWith('/ci.yml') ? 'ci' : run.path.endsWith('/staging.yml') ? 'staging' : run.path.endsWith('/production.yml') ? 'production' : 'other';
export const stateOf = (run: GhRun): RunState => run.status === 'completed' ? (run.conclusion === 'success' ? 'ok' : run.conclusion === 'skipped' || run.conclusion === 'cancelled' || run.conclusion === 'neutral' ? 'skipped' : 'failed') : run.status === 'in_progress' ? 'running' : 'queued';
/** The SHA a deploy run is about: the run title carries it ("Deploy staging <sha>"), head_sha is only the ref it started from. */
export const deployedSha = (run: GhRun): string => FULL_SHA.exec(run.display_title)?.[0] ?? run.head_sha;
export const prNumberOf = (run: GhRun): number | null => run.pull_requests?.[0]?.number ?? (/\(#(\d+)\)\s*$/.exec(run.display_title)?.[1] ? Number(/\(#(\d+)\)\s*$/.exec(run.display_title)![1]) : null);
export const pullNumbersFrom = (messages: readonly string[]): number[] => {
  const found = new Set<number>();
  for (const message of messages) for (const match of message.split('\n')[0]!.matchAll(/\(#(\d+)\)/g)) found.add(Number(match[1]));
  return [...found].sort((a, b) => a - b);
};
const seconds = (from: string | null | undefined, to: string | number): number => Math.max(0, Math.round((new Date(to).getTime() - new Date(from ?? 0).getTime()) / 1000));
const startedAt = (run: GhRun): string => run.run_started_at ?? run.created_at;
const cleanTitle = (title: string): string => title.replace(/\s*\(#\d+\)\s*$/, '').replace(/^Deploy (staging|production) [0-9a-f]{40}$/, 'Deploy');

export function averageCiSeconds(runs: readonly GhRun[]): number | null {
  const done = runs.filter((run) => kindOf(run) === 'ci' && run.status === 'completed' && run.conclusion === 'success').slice(0, 10).map((run) => seconds(startedAt(run), run.updated_at)).filter((value) => value > 30);
  return done.length ? Math.round(done.reduce((sum, value) => sum + value, 0) / done.length) : null;
}

function progressOf(jobs: readonly GhJob[]): { done: number; total: number; current: string | null } {
  const steps = jobs.flatMap((job) => job.steps ?? []).filter((step) => !/^(Set up job|Complete job|Post )/.test(step.name));
  const done = steps.filter((step) => step.status === 'completed').length;
  const current = steps.find((step) => step.status === 'in_progress')?.name ?? null;
  return { done, total: steps.length, current };
}

const stepLabels: [RegExp, string][] = [[/checkout|clean workspace|setup node|install/i, 'Menyiapkan kode'], [/lint/i, 'Memeriksa penulisan kode'], [/typecheck/i, 'Memeriksa tipe data'], [/test/i, 'Tes otomatis'], [/build/i, 'Membangun aplikasi'], [/browser|playwright/i, 'Uji di peramban'], [/image|docker|push/i, 'Membuat paket aplikasi'], [/deploy|ssh|migrat|restart|health|ready|verify/i, 'Memasang aplikasi']];
export const plainStep = (name: string | null): string | null => name ? stepLabels.find(([pattern]) => pattern.test(name))?.[1] ?? name : null;

const ORDER: Record<QueueItem['state'], number> = { testing: 0, queued: 1, ready: 2, broken: 3, waiting: 4 };

export function buildReleaseSnapshot(raw: RawRelease, now = Date.now()): ReleaseSnapshot {
  const runs = [...raw.runs].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const active = runs.filter((run) => stateOf(run) === 'running' || stateOf(run) === 'queued');
  const running = active.filter((run) => stateOf(run) === 'running');
  const first = running[0] ?? null;
  const avg = averageCiSeconds(runs);

  let working: WorkingNow | null = null;
  if (first) {
    const kind = kindOf(first);
    const progress = progressOf(raw.jobsByRun[first.id] ?? []);
    // A run can wait in the queue long after GitHub stamps run_started_at; the first job that reached the runner is the real start.
    const jobStarts = (raw.jobsByRun[first.id] ?? []).filter((job) => job.status !== 'queued' && job.started_at).map((job) => job.started_at!).sort();
    const began = jobStarts[0] ?? startedAt(first);
    const percent = progress.total ? Math.min(99, Math.round((progress.done / progress.total) * 100)) : avg ? Math.min(95, Math.round((seconds(began, now) / avg) * 100)) : 0;
    working = { kind, run_id: first.id, title: cleanTitle(first.display_title), pr_number: kind === 'ci' ? prNumberOf(first) : null, sha: deployedSha(first), started_at: began, step_done: progress.done, step_total: progress.total, step_name: plainStep(progress.current), percent, avg_seconds: kind === 'ci' ? avg : null, url: first.html_url };
  }

  const staged = runs.filter((run) => kindOf(run) === 'staging');
  const stagedReal = staged.filter((run) => stateOf(run) !== 'skipped');
  const lastStagingOk = stagedReal.find((run) => stateOf(run) === 'ok') ?? null;
  const latestStaging = stagedReal[0] ?? null;
  const prods = runs.filter((run) => kindOf(run) === 'production');
  const lastProdOk = prods.find((run) => stateOf(run) === 'ok') ?? null;
  const latestProd = prods.find((run) => stateOf(run) !== 'skipped') ?? null;
  const stagingState = !latestStaging ? 'none' : stateOf(latestStaging) === 'ok' ? 'ok' : stateOf(latestStaging) === 'failed' ? 'failed' : 'running';
  const productionState = !latestProd ? 'none' : stateOf(latestProd) === 'ok' ? 'ok' : stateOf(latestProd) === 'failed' ? 'failed' : 'running';
  const failedStep = stagingState === 'failed' && latestStaging ? (raw.jobsByRun[latestStaging.id] ?? []).flatMap((job) => job.steps ?? []).find((step) => step.conclusion === 'failure')?.name ?? null : null;
  const stagingSha = lastStagingOk ? deployedSha(lastStagingOk) : null;
  const prodSha = lastProdOk ? deployedSha(lastProdOk) : null;
  const mainSha = raw.main?.sha ?? null;

  const pendingNumbers = raw.pendingMessages ? pullNumbersFrom(raw.pendingMessages) : [];
  const pendingCount = raw.pendingMessages ? Math.max(pendingNumbers.length, raw.pendingMessages.length ? 1 : 0) : 0;

  // CI result per PR head commit, for the queue list.
  const ciByHead = new Map<string, GhRun>();
  for (const run of runs) if (kindOf(run) === 'ci' && run.event === 'pull_request' && !ciByHead.has(run.head_sha)) ciByHead.set(run.head_sha, run);
  const queue: QueueItem[] = raw.pulls.map((pull) => {
    const ci = ciByHead.get(pull.head.sha);
    const ciState = ci ? stateOf(ci) : null;
    const state: QueueItem['state'] = ciState === 'running' ? 'testing' : ciState === 'queued' ? 'queued' : ciState === 'failed' ? 'broken' : !pull.draft && ciState === 'ok' ? 'ready' : 'waiting';
    return { number: pull.number, title: pull.title, draft: pull.draft, state };
  }).sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.number - b.number);

  const events: EventItem[] = runs.filter((run) => stateOf(run) !== 'skipped').slice(0, 7).map((run) => {
    const kind = kindOf(run); const state = stateOf(run);
    const clock = state === 'ok' || state === 'failed' ? run.updated_at : startedAt(run);
    const pr = prNumberOf(run);
    const what = kind === 'ci' ? 'Tes ' + (pr ? 'perubahan #' + pr : 'versi utama') : kind === 'staging' ? 'Pemasangan ke Staging (' + deployedSha(run).slice(0, 7) + ')' : kind === 'production' ? 'Pemasangan ke aplikasi asli (' + deployedSha(run).slice(0, 7) + ')' : run.name;
    const verb = state === 'ok' ? (kind === 'ci' ? 'lulus' : 'berhasil') : state === 'failed' ? 'gagal' : state === 'running' ? 'sedang berjalan' : 'mengantre';
    const tone: EventItem['tone'] = state === 'ok' ? 'ok' : state === 'failed' ? 'bad' : state === 'running' ? 'info' : 'neutral';
    return { at: clock, tone, text: what + ' ' + verb };
  });

  const runner = raw.runners?.find((item) => item.name === 'caked-vps') ?? raw.runners?.[0] ?? null;
  let stalledMinutes: number | null = null;
  if (!first && active.length && !runner?.busy) {
    const lastDone = Math.max(0, ...runs.filter((run) => stateOf(run) === 'ok' || stateOf(run) === 'failed').map((run) => Date.parse(run.updated_at)));
    const oldestWaiting = Math.min(...active.map((run) => Date.parse(run.created_at)));
    const idleMinutes = Math.floor((now - Math.max(lastDone, oldestWaiting)) / 60_000);
    if (idleMinutes >= 10) stalledMinutes = idleMinutes;
  }
  const runnerKnown = Boolean(runner);
  const stagingIsMain = Boolean(mainSha && stagingSha && mainSha === stagingSha);

  const prodBusy = prods.some((run) => stateOf(run) === 'running' || stateOf(run) === 'queued');
  const deployReason = !mainSha ? 'Versi utama belum terbaca.' : prodBusy ? 'Pemasangan ke aplikasi asli sedang berjalan.' : !stagingIsMain ? 'Staging belum memakai versi terbaru.' : stagingState !== 'ok' ? 'Staging belum berhasil dipasang.' : mainSha === prodSha ? 'Aplikasi asli sudah memakai versi terbaru.' : null;
  // A staging retry deploys the image CI built for the newest main commit, so that CI must have passed and nothing may still be running for it.
  const mainCiOk = Boolean(mainSha && runs.some((run) => kindOf(run) === 'ci' && run.event === 'push' && run.head_sha === mainSha && stateOf(run) === 'ok'));
  const busyForMain = active.some((run) => kindOf(run) === 'staging' || (kindOf(run) === 'ci' && run.head_sha === mainSha));
  const retryReason = !mainSha ? 'Versi utama belum terbaca.' : stagingState !== 'failed' ? 'Pemasangan Staging terakhir tidak gagal.' : busyForMain ? 'Masih ada proses yang berjalan untuk versi terbaru.' : !mainCiOk ? 'Tes versi terbaru belum lulus.' : null;

  return {
    generated_at: new Date(now).toISOString(),
    runner: { known: runnerKnown, online: runner ? runner.status === 'online' : null, busy: runner ? runner.busy : null, name: runner?.name ?? null },
    working,
    waiting_runs: Math.max(0, active.length - (first ? 1 : 0)),
    stalled_minutes: stalledMinutes,
    staging: { sha: stagingSha, at: lastStagingOk?.updated_at ?? null, state: stagingState, failed_step: failedStep, is_main: stagingIsMain },
    production: { sha: prodSha, at: lastProdOk?.updated_at ?? null, state: productionState },
    main: raw.main,
    pending: { numbers: pendingNumbers, count: pendingCount },
    queue, events,
    actions: { deploy_production: { available: deployReason === null, reason: deployReason, sha: mainSha }, retry_staging: { available: retryReason === null, reason: retryReason, sha: mainSha } },
  };
}

export type CheckItem = { text: string; indicator: string };
/** Reads the "## Daftar cek staging" section of a PR description: lines "- [ ] <alamat/role/halaman>: <indikator berhasil>". */
export function parseChecklist(body: string | null | undefined): CheckItem[] {
  const lines = (body ?? '').split(/\r?\n/);
  const start = lines.findIndex((line) => /^#{1,6}\s*daftar cek\b/i.test(line.trim()));
  if (start < 0) return [];
  const items: CheckItem[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line.trim())) break;
    const match = /^\s*[-*]\s*\[[ xX]\]\s*(.+?)\s*$/.exec(line);
    if (!match) continue;
    const cut = match[1]!.indexOf(': ');
    items.push(cut > 0 ? { text: match[1]!.slice(0, cut).trim(), indicator: match[1]!.slice(cut + 2).trim() } : { text: match[1]!, indicator: '' });
  }
  return items.slice(0, 30);
}
