import { describe, expect, it } from 'vitest';
import { clampPan, clampScale, distance, MAX_SCALE, MIN_SCALE, midpoint, resetState, wheelFactor, zoomAt } from '../src/web/ui/zoom-logic.js';

const frame = { w: 400, h: 300 };

describe('photo zoom maths', () => {
  it('limits the scale between 100% and 800%', () => {
    expect(clampScale(0.2)).toBe(MIN_SCALE);
    expect(clampScale(99)).toBe(MAX_SCALE);
    expect(clampScale(2)).toBe(2);
  });

  it('keeps the point under the finger fixed while zooming', () => {
    const next = zoomAt({ scale: 1, x: 0, y: 0 }, 3, { x: 100, y: 80 }, frame, frame);
    expect(next.scale).toBe(3);
    expect((100 - next.x) / 3).toBeCloseTo(100, 5);
    expect((80 - next.y) / 3).toBeCloseTo(80, 5);
  });

  it('never leaves a gap: panning is clamped to the frame edges', () => {
    expect(clampPan({ scale: 2, x: 50, y: 50 }, frame, frame)).toEqual({ scale: 2, x: 0, y: 0 });
    expect(clampPan({ scale: 2, x: -999, y: -999 }, frame, frame)).toEqual({ scale: 2, x: -400, y: -300 });
  });

  it('zooming out to 100% recentres and reset returns to the start', () => {
    const zoomed = zoomAt({ scale: 1, x: 0, y: 0 }, 4, { x: 380, y: 280 }, frame, frame);
    expect(zoomAt(zoomed, 1, { x: 10, y: 10 }, frame, frame)).toEqual({ scale: 1, x: 0, y: 0 });
    expect(resetState(frame, frame)).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it('pinch helpers and wheel direction', () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(midpoint({ x: 0, y: 0 }, { x: 10, y: 20 })).toEqual({ x: 5, y: 10 });
    expect(wheelFactor(-100)).toBeGreaterThan(1);
    expect(wheelFactor(100)).toBeLessThan(1);
  });
});
