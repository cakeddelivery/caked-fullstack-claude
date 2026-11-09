import { describe, expect, it } from 'vitest';
import { effectiveNext, groupKey, isTransientStatus, refToken, resolvePath } from '../src/web/ui/offline-logic.js';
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
});
