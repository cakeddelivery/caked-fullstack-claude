import { describe, expect, it } from 'vitest';
import { isClosedDay, isWithinHours, jakartaDayOfWeek } from '../src/shared/time.js';

// Fixed instants in Asia/Jakarta (UTC+7, no daylight saving): 10:30 and 23:30 WIB, both Thursday 15 Jan 2026.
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

describe('jakartaDayOfWeek', () => {
  it('returns 0=Sunday..6=Saturday in Asia/Jakarta, independent of the instant\'s UTC-side date', () => {
    expect(jakartaDayOfWeek(morning)).toBe(4); // Thursday
    expect(jakartaDayOfWeek(lateNight)).toBe(4); // still Thursday in Jakarta, even though UTC has already rolled past
    expect(jakartaDayOfWeek(new Date('2026-01-18T20:00:00Z'))).toBe(1); // 2026-01-19 03:00 WIB = Monday
  });
});

describe('isClosedDay', () => {
  it('is closed only on a listed day (Thursday = 4), by Jakarta date', () => {
    expect(isClosedDay([4], morning)).toBe(true);
    expect(isClosedDay([4], lateNight)).toBe(true);
    expect(isClosedDay([0, 6], morning)).toBe(false);
    expect(isClosedDay([], morning)).toBe(false);
    expect(isClosedDay(null, morning)).toBe(false);
  });
});
