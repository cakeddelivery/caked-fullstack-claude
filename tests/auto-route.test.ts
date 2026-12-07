import { describe, expect, it } from 'vitest';
import { autoRoute } from '../src/modules/orders/auto-route.js';

// Titik nol near Lamongan; one degree of longitude is about 110 km here, so 0.1 degree is about 11 km.
const origin: [number, number] = [112.33, -7.12];

describe('autoRoute (Cak Ed, 30 Nov and 7 Des 2026)', () => {
  it('is Sejalan when the second place lies on the way to the first, within 1% extra distance', () => {
    expect(autoRoute(origin, [112.43, -7.12], [112.53, -7.12])).toBe('SEJALAN');
    expect(autoRoute(origin, [112.53, -7.12], [112.43, -7.12])).toBe('SEJALAN');
  });
  it('is Searah when the directions differ by 45 degrees or less but the detour is bigger than 1%', () => {
    expect(autoRoute(origin, [112.43, -7.12], [112.53, -7.17])).toBe('SEARAH');
  });
  it('is Beda arah when the directions differ by more than 45 degrees', () => {
    expect(autoRoute(origin, [112.43, -7.12], [112.33, -7.22])).toBe('BEDA_ARAH');
    expect(autoRoute(origin, [112.43, -7.12], [112.23, -7.12])).toBe('BEDA_ARAH');
  });
  it('falls back to Beda arah when a position is missing', () => {
    expect(autoRoute(null, [112.43, -7.12], [112.53, -7.12])).toBe('BEDA_ARAH');
    expect(autoRoute(origin, null, [112.53, -7.12])).toBe('BEDA_ARAH');
    expect(autoRoute(origin, [112.43, -7.12], null)).toBe('BEDA_ARAH');
  });
});
