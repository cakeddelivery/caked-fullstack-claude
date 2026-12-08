import { pointInside, type Position } from '../regionmap/geo.js';
import { bearingAngle, classifyRoute, straightMeters, straightOffsetMeters } from '../pricing/route-detect.js';
import type { RouteType } from '../pricing/quote.js';

/**
 * Rute of two NO LAMKOT places measured from the titik nol of the area, decided by the system (Cak Ed, 7 Des 2026: the same rule as
 * Driver orders, set by the system). It uses the rule of Rute Otomatis (route-detect.ts: simpang within 100 m is Sejalan, bearing within
 * 45 degrees is Searah, else Beda arah) with straight-line distances; road distance (OSRM) can replace the offset later.
 * Any missing point gives Beda arah, the cautious default of Driver orders. Positions are [lng, lat].
 */
export function autoRoute(origin: Position | null, one: Position | null, other: Position | null): RouteType {
  if (!origin || !one || !other) return 'BEDA_ARAH';
  const point = (position: Position) => ({ latitude: position[1], longitude: position[0] });
  const squared = (position: Position): number => (position[0] - origin[0]) ** 2 + (position[1] - origin[1]) ** 2;
  // B is the place visited first on the way out: the one nearer to the titik nol.
  const [near, far] = squared(one) <= squared(other) ? [one, other] : [other, one];
  return classifyRoute(straightOffsetMeters(point(origin), point(near), point(far)), bearingAngle(point(origin), point(near), point(far)), straightMeters(point(origin), point(far))).route;
}

/** A point inside a region's map shape, for places that have no coordinates of their own. */
export function regionPoint(geometry: Parameters<typeof pointInside>[0]): Position { return pointInside(geometry); }
