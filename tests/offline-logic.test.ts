import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { effectiveNext, groupKey, isTransientStatus, lateBody, refToken, resolvePath } from '../src/web/ui/offline-logic.js';
import { RIDE_STEPS, STEPS } from '../src/web/views/order-meta.js';

describe('Driver offline queue rules', () => {
  it('groups actions by order, whether it is known by id or only by a local reference', () => {
    expect(groupKey({ path: 'driver/orders/abc/progress' })).toBe('abc');
    expect(groupKey({ path: 'driver/orders', ref: 'r1' })).toBe(refToken('r1'));
    expect(groupKey({ path: 'driver/orders/{ref:r1}/progress' })).toBe('{ref:r1}');
    expect(groupKey({ path: 'driver/deposits' })).toBeNull();
  });

  it('swaps a local reference for the real order id only once the order exists', () => {
    const refs = new Map([['r1', 'order-9']]);
    expect(resolvePath('driver/orders/{ref:r1}/progress', refs)).toBe('driver/orders/order-9/progress');
    expect(resolvePath('driver/orders/{ref:r2}/progress', refs)).toBeNull();
    expect(resolvePath('driver/orders/x/progress', refs)).toBe('driver/orders/x/progress');
  });

  it('marks a progress step as sent late, so the server neither calls it too soon nor asks about the region', () => {
    const step = { progress_type: 'ARRIVED_PICKUP', expected_version: 0 };
    expect(lateBody('driver-progress', step)).toEqual({ ...step, queued: true });
    // How long it waited on the phone goes along, so the charge tunggu uses the time it was pressed (Cak Ed, 28 Des 2026).
    expect(lateBody('driver-progress', step, 1_000, 91_000)).toEqual({ ...step, queued: true, waited_seconds: 90 });
    expect(lateBody('driver-progress', step, 0, 200_000_000)).toEqual({ ...step, queued: true, waited_seconds: 86_400 });
    expect(lateBody('driver-payment', { payment_method: 'CASH_COD' })).toEqual({ payment_method: 'CASH_COD' });
  });

  it('treats busy or failing servers as "try again later", and validation errors as a conflict to review', () => {
    for (const status of [408, 429, 500, 502, 503]) expect(isTransientStatus(status)).toBe(true);
    for (const status of [400, 403, 404, 409, 422]) expect(isTransientStatus(status)).toBe(false);
  });

  it('continues the steps after the last one saved offline', () => {
    expect(effectiveNext(STEPS, 'GOING_TO_PICKUP', null)).toBe('GOING_TO_PICKUP');
    expect(effectiveNext(STEPS, 'GOING_TO_PICKUP', 'GOING_TO_PICKUP')).toBe('ARRIVED_PICKUP');
    expect(effectiveNext(STEPS, 'GOING_TO_PICKUP', 'ARRIVED_CUSTOMER')).toBe('COMPLETED');
    expect(effectiveNext(STEPS, 'GOING_TO_PICKUP', 'COMPLETED')).toBeNull();
    expect(effectiveNext(RIDE_STEPS, 'GOING_TO_PICKUP', 'ARRIVED_PICKUP')).toBe('GOING_TO_CUSTOMER');
    expect(effectiveNext(STEPS, null, 'UNKNOWN')).toBeNull();
  });

  // get() repeats a failed read silently (1.5 s, then 4 s). A driver on a weak signal must not wait for that when the phone already holds an answer.
  it('goes straight to the stored outlets when the signal fails, without waiting for the silent retries', () => {
    const root = new URL('../src/web/', import.meta.url);
    const lines = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts'))
      .flatMap((name) => readFileSync(new URL(name, root), 'utf8').split('\n').map((line) => ({ name, line })))
      .filter(({ line }) => /\bget<.*timeoutMs: \d+.*\}\)\.catch\(/.test(line));
    expect(lines.length).toBeGreaterThanOrEqual(4);
    expect(lines.filter(({ line }) => !line.includes('retry: false')).map(({ name }) => name)).toEqual([]);
  });
});
