import { distanceMeters, pointInside, type Position } from '../regionmap/geo.js';
import type { RouteType } from '../pricing/quote.js';

/** Sejalan when going 0 → B → C adds at most 1% over going 0 → C directly; otherwise Searah when the two directions from 0 differ by at most 45°; else Beda arah (Cak Ed, 30 Nov 2026). */
export const SEJALAN_MAX_EXTRA = 0.01;
export const SEARAH_MAX_ANGLE_DEGREES = 45;

/**
 * Rute of two NO LAMKOT places measured from the titik nol of the area, decided by the system (Cak Ed, 7 Des 2026: the same rule as
 * Driver orders, set by the system). Distances here are straight lines; road distance (OSRM) replaces them when the Rute Otomatis thread delivers it.
 * Any missing point gives Beda arah, the cautious default of Driver orders. Positions are [lng, lat].
 */
export function autoRoute(origin: Position | null, one: Position | null, other: Position | null): RouteType {
  if (!origin || !one || !other) return 'BEDA_ARAH';
  // B is the place visited first on the way out: the one nearer to the titik nol.
  const [near, far] = distanceMeters(origin, one) <= distanceMeters(origin, other) ? [one, other] : [other, one];
  const direct = distanceMeters(origin, far);
  if (direct <= 0) return 'BEDA_ARAH';
  if (distanceMeters(origin, near) + distanceMeters(near, far) <= direct * (1 + SEJALAN_MAX_EXTRA)) return 'SEJALAN';
  const rad = Math.PI / 180;
  const vector = (to: Position): [number, number] => [(to[0] - origin[0]) * Math.cos(origin[1] * rad), to[1] - origin[1]];
  const [ax, ay] = vector(near);
  const [bx, by] = vector(far);
  const lengths = Math.hypot(ax, ay) * Math.hypot(bx, by);
  if (lengths === 0) return 'BEDA_ARAH';
  const angle = Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / lengths))) / rad;
  return angle <= SEARAH_MAX_ANGLE_DEGREES ? 'SEARAH' : 'BEDA_ARAH';
}

/** A point inside a region's map shape, for places that have no coordinates of their own. */
export function regionPoint(geometry: Parameters<typeof pointInside>[0]): Position { return pointInside(geometry); }
