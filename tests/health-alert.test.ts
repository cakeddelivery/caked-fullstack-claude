import { describe, expect, it } from 'vitest';
import { evaluateHealthAlert, initialAlertState } from '../src/modules/health/alert.js';

const ok = { db: { status: 'ok' as const }, outbox: { status: 'ok' as const } };
const red = { db: { status: 'ok' as const }, outbox: { status: 'fail' as const } };
const HOUR = 60 * 60_000;

describe('health alert decisions', () => {
  it('stays quiet when healthy', () => {
    expect(evaluateHealthAlert(initialAlertState(), ok, 0).message).toBeNull();
  });

  it('needs two red passes in a row before alerting', () => {
    const first = evaluateHealthAlert(initialAlertState(), red, 0);
    expect(first.message).toBeNull();
    const second = evaluateHealthAlert(first.state, red, 1);
    expect(second.message?.kind).toBe('ALERT');
    expect(second.message?.text).toContain('Antrean WhatsApp');
  });

  it('a single red pass between green ones never alerts', () => {
    const first = evaluateHealthAlert(initialAlertState(), red, 0);
    const back = evaluateHealthAlert(first.state, ok, 1);
    expect(back.message).toBeNull();
    expect(evaluateHealthAlert(back.state, red, 2).message).toBeNull();
  });

  it('repeats only after six hours, and at once when another check fails', () => {
    let state = evaluateHealthAlert(evaluateHealthAlert(initialAlertState(), red, 0).state, red, 1).state;
    const again = evaluateHealthAlert(state, red, 2 * HOUR);
    expect(again.message).toBeNull();
    state = again.state;
    expect(evaluateHealthAlert(state, red, 7 * HOUR).message?.kind).toBe('ALERT');
    const worse = evaluateHealthAlert(state, { ...red, disk: { status: 'fail' as const } }, 2 * HOUR);
    expect(worse.message?.text).toContain('Disk');
  });

  it('sends one recovery message after an alert, then nothing', () => {
    const alerted = evaluateHealthAlert(evaluateHealthAlert(initialAlertState(), red, 0).state, red, 1).state;
    const recovered = evaluateHealthAlert(alerted, ok, 2);
    expect(recovered.message?.kind).toBe('RECOVERY');
    expect(evaluateHealthAlert(recovered.state, ok, 3).message).toBeNull();
  });
});

describe('disk early warning', () => {
  it('warns once a day between 10% and 20% free, never above, never twice', async () => {
    const { diskWarningMessage } = await import('../src/modules/health/alert.js');
    expect(diskWarningMessage(0.5, null, '2026-11-08')).toBeNull();
    expect(diskWarningMessage(null, null, '2026-11-08')).toBeNull();
    expect(diskWarningMessage(0.15, null, '2026-11-08')).toContain('15%');
    expect(diskWarningMessage(0.15, '2026-11-08', '2026-11-08')).toBeNull();
    expect(diskWarningMessage(0.15, '2026-11-07', '2026-11-08')).not.toBeNull();
    expect(diskWarningMessage(0.05, null, '2026-11-08')).toBeNull();
  });
});

describe('daily close catch-up', () => {
  it('re-runs a missing, failed or stuck close but leaves finished and fresh ones alone', async () => {
    const { needsCatchUp } = await import('../src/modules/finance/daily-close.js');
    const now = Date.now();
    const ago = (minutes: number) => new Date(now - minutes * 60_000);
    expect(needsCatchUp(undefined, now)).toBe(true);
    expect(needsCatchUp({ status: 'COMPLETED', startedAt: ago(999) }, now)).toBe(false);
    expect(needsCatchUp({ status: 'RUNNING', startedAt: ago(3) }, now)).toBe(false);
    expect(needsCatchUp({ status: 'RUNNING', startedAt: ago(30) }, now)).toBe(true);
    expect(needsCatchUp({ status: 'FAILED', startedAt: ago(5) }, now)).toBe(false);
    expect(needsCatchUp({ status: 'FAILED', startedAt: ago(20) }, now)).toBe(true);
  });
});
