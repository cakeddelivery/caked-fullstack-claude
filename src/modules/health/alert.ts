import type { Database } from '../../db/client.js';
import { enqueueMessage } from '../notifications/outbox.js';
import { isHealthy, runHealthChecks, type HealthChecks } from './checks.js';

/**
 * WhatsApp alert to the Owner when /health/ready would turn red (Owner, 21 Okt 2026). Checks run every 5 minutes; an alert
 * needs two red passes in a row so a single slow query does not wake anyone. While the same problem lasts it repeats every
 * 6 hours, a different set of failing checks alerts at once, and one "pulih" message follows when everything is green again.
 */

const TICK_MS = 5 * 60_000;
const CONFIRM_PASSES = 2;
const REPEAT_MS = 6 * 60 * 60_000;

const LABEL: Record<string, string> = {
  db: 'Database tidak bisa diakses',
  outbox: 'Antrean WhatsApp bermasalah (banyak pesan gagal atau tertahan)',
  disk: 'Disk server hampir penuh',
  daily_close: 'Tutup buku harian kemarin gagal atau macet',
};

export type AlertState = { redPasses: number; alertedSignature: string | null; alertedAt: number };
export const initialAlertState = (): AlertState => ({ redPasses: 0, alertedSignature: null, alertedAt: 0 });

export const failingChecks = (checks: HealthChecks): string[] => Object.entries(checks).filter(([, check]) => check.status === 'fail').map(([name]) => name).sort();

/** Pure decision step: returns the next state and the message to send, if any. */
export function evaluateHealthAlert(state: AlertState, checks: HealthChecks, now: number): { state: AlertState; message: { kind: 'ALERT' | 'RECOVERY'; text: string; dedupeKey: string } | null } {
  if (isHealthy(checks)) {
    if (state.alertedSignature) return { state: initialAlertState(), message: { kind: 'RECOVERY', text: 'Cak Ed: sistem sudah pulih, semua pemeriksaan kesehatan kembali normal.', dedupeKey: 'health-ok:' + state.alertedAt } };
    return { state: initialAlertState(), message: null };
  }
  const failing = failingChecks(checks);
  const signature = failing.join(',');
  const redPasses = state.redPasses + 1;
  if (redPasses < CONFIRM_PASSES) return { state: { ...state, redPasses }, message: null };
  const changed = signature !== state.alertedSignature;
  if (!changed && now - state.alertedAt < REPEAT_MS) return { state: { ...state, redPasses }, message: null };
  const text = ['Peringatan sistem Cak Ed:', ...failing.map((name) => '- ' + (LABEL[name] ?? name)), '', 'Mohon dicek. Detail ada di /health/ready.'].join('\n');
  return { state: { redPasses, alertedSignature: signature, alertedAt: now }, message: { kind: 'ALERT', text, dedupeKey: 'health-alert:' + signature + ':' + now } };
}

export function startHealthAlertScheduler(db: Database, phones: string[], log: { info: (message: string) => void; error: (message: string) => void }): () => void {
  if (!phones.length) return () => undefined;
  let busy = false;
  let state = initialAlertState();
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const outcome = evaluateHealthAlert(state, await runHealthChecks(db), Date.now());
      state = outcome.state;
      if (outcome.message) {
        const { kind, text, dedupeKey } = outcome.message;
        for (const phone of phones) await enqueueMessage(db, { kind: 'HEALTH_' + kind, recipient: phone, body: text, dedupeKey: dedupeKey + ':' + phone, entityType: 'health', ttlHours: 6 });
        log.info('Health ' + kind.toLowerCase() + ' queued for ' + phones.length + ' recipient(s).');
      }
    } catch (error) {
      log.error('Health alert pass failed: ' + (error instanceof Error ? error.message : 'unknown'));
    } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), TICK_MS);
  timer.unref();
  return () => clearInterval(timer);
}
