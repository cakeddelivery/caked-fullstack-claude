import { describe, expect, it } from 'vitest';
import { isWithinHours } from '../src/shared/time.js';

// Fixed instants in Asia/Jakarta (UTC+7, no daylight saving): 10:30 and 23:30 WIB.
const morning = new Date('2026-01-15T03:30:00Z');
const lateNight = new Date('2026-01-15T16:30:00Z');

describe('isWithinHours', () => {
  it('treats an unset schedule as always open', () => {
    expect(isWithinHours(null, null, morning)).toBe(true);
    expect(isWithinHours('08:00', null, morning)).toBe(true);
    expect(isWithinHours(null, '21:00', morning)).toBe(true);
  });

  it('handles a same-day window', () => {
    expect(isWithinHours('08:00', '21:00', morning)).toBe(true);
    expect(isWithinHours('08:00', '21:00', lateNight)).toBe(false);
  });

  it('handles an overnight window that wraps past midnight', () => {
    expect(isWithinHours('18:00', '02:00', lateNight)).toBe(true);
    expect(isWithinHours('18:00', '02:00', morning)).toBe(false);
  });
});
