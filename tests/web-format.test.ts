import { describe, expect, it } from 'vitest';
import { untilClock } from '../src/web/ui/format.js';

describe('jam berakhirnya verifikasi', () => {
  it('is only a time when it ends today', () => {
    expect(untilClock('2026-12-22T14:41:00.000Z', new Date('2026-12-22T02:41:00.000Z'))).toBe('21.41');
  });
  it('says Besok when twelve hours run past midnight in Lamongan, not in the time zone of the phone', () => {
    expect(untilClock('2026-12-22T23:30:00.000Z', new Date('2026-12-22T11:30:00.000Z'))).toBe('Besok 06.30');
    expect(untilClock('2026-12-22T16:59:00.000Z', new Date('2026-12-22T04:59:00.000Z'))).toBe('23.59');
  });
});
