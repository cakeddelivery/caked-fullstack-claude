/**
 * How many items wait for this account's decision, and which menu shows each count (Cak Ed, 22 Des 2026: verification must
 * show the moment it arrives). The Admin shell reads `admin/queues` after every signal and publishes the answer here, so the
 * menu, the bottom bar and the Dashboard always show the same numbers from one request.
 */
export type WaitingCounts = Record<string, number>;

/** Menu path to the queues it opens; the keys come from src/modules/dashboard/queues.ts. */
export const MENU_QUEUES: Record<string, readonly string[]> = {
  '/driver/verifikasi': ['driver_applications'],
  '/driver/perubahan': ['driver_changes'],
  '/driver/izin': ['driver_leaves'],
  '/driver/klasemen': ['reward_claims'],
  '/pendaftaran-staf': ['staff_applications'],
  '/voucher': ['voucher_approvals'],
  '/merchant/pendaftaran': ['merchant_applications'],
  '/driver/collector': ['outlet_submissions'],
  '/master?tab=banner-submissions': ['banner_submissions'],
  '/keuangan?tab=deposits': ['deposits'],
  '/keuangan?tab=claims': ['claims'],
  '/keuangan?tab=refunds': ['refunds'],
};

/** What a tab of the phone's bottom bar counts: the queues its page leads to. */
export const BAR_QUEUES: Record<string, readonly string[]> = {
  '/driver': ['driver_applications'],
  '/keuangan': ['deposits', 'claims', 'refunds'],
};

const sum = (keys: readonly string[], counts: WaitingCounts): number => keys.reduce((total, key) => total + (counts[key] ?? 0), 0);
export const waitingFor = (path: string, counts: WaitingCounts): number => sum(MENU_QUEUES[path] ?? [], counts);
export const waitingIn = (paths: readonly string[], counts: WaitingCounts): number => paths.reduce((total, path) => total + waitingFor(path, counts), 0);
export const waitingOnBar = (path: string, counts: WaitingCounts): number => sum(BAR_QUEUES[path] ?? [], counts);

/** What waits behind the phone's menu button: everything in the menu that no tab of the bottom bar counts already. */
export function offBarCount(menuPaths: readonly string[], barPaths: readonly string[], counts: WaitingCounts): number {
  const onBar = new Set(barPaths.flatMap((path) => BAR_QUEUES[path] ?? []));
  return sum([...new Set(menuPaths.flatMap((path) => MENU_QUEUES[path] ?? []))].filter((key) => !onBar.has(key)), counts);
}

let latest: WaitingCounts = {};
const watchers = new Set<{ host: { isConnected: boolean }; fn: (counts: WaitingCounts) => void }>();

export const latestWaiting = (): WaitingCounts => latest;

export function publishWaiting(counts: WaitingCounts): void {
  latest = counts;
  for (const watcher of [...watchers]) {
    if (watcher.host.isConnected) watcher.fn(counts);
    else watchers.delete(watcher);
  }
}

/** Runs `fn` with every new count while `host` is on the page. */
export function onWaiting(host: { isConnected: boolean }, fn: (counts: WaitingCounts) => void): void {
  watchers.add({ host, fn });
}
