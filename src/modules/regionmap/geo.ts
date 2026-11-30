/**
 * Pure geometry for Peta Region (Cak Ed, 22 Nov 2026, poin 26): point-in-polygon on GeoJSON, ring assembly of OpenStreetMap
 * relations, and simplification. No database and no network, so everything here is unit-tested.
 */
import clip from './vendor/polygon-clipping.js';

export type Position = [number, number]; // [longitude, latitude]
export type Ring = Position[];
export type Polygon = { type: 'Polygon'; coordinates: Ring[] };
export type MultiPolygon = { type: 'MultiPolygon'; coordinates: Ring[][] };
export type Geometry = Polygon | MultiPolygon;
export type BBox = { minLng: number; minLat: number; maxLng: number; maxLat: number };

export function isGeometry(value: unknown): value is Geometry {
  if (!value || typeof value !== 'object') return false;
  const geometry = value as { type?: unknown; coordinates?: unknown };
  const validRing = (ring: unknown): boolean => Array.isArray(ring) && ring.length >= 4 && ring.every((point) => Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[0] as number) <= 180 && Math.abs(point[1] as number) <= 90);
  const validPolygon = (polygon: unknown): boolean => Array.isArray(polygon) && polygon.length >= 1 && polygon.every(validRing);
  if (geometry.type === 'Polygon') return validPolygon(geometry.coordinates);
  if (geometry.type === 'MultiPolygon') return Array.isArray(geometry.coordinates) && geometry.coordinates.length >= 1 && geometry.coordinates.every(validPolygon);
  return false;
}

export function polygonsOf(geometry: Geometry): Ring[][] {
  return geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
}

export function bboxOf(geometry: Geometry): BBox {
  let minLng = Infinity; let minLat = Infinity; let maxLng = -Infinity; let maxLat = -Infinity;
  for (const polygon of polygonsOf(geometry)) for (const [lng, lat] of polygon[0] ?? []) {
    if (lng < minLng) minLng = lng; if (lng > maxLng) maxLng = lng; if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
  }
  return { minLng, minLat, maxLng, maxLat };
}

function inRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!; const [xj, yj] = ring[j]!;
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** True when the point is inside the polygon (outer ring minus holes), for Polygon and MultiPolygon alike. */
export function containsPoint(geometry: Geometry, lng: number, lat: number): boolean {
  return polygonsOf(geometry).some((polygon) => {
    const [outer, ...holes] = polygon;
    return Boolean(outer) && inRing(lng, lat, outer!) && !holes.some((hole) => inRing(lng, lat, hole));
  });
}

/** Signed planar area of a ring in square degrees (only used to compare sizes and to pick the biggest polygon). */
export function ringArea(ring: Ring): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += (ring[j]![0] + ring[i]![0]) * (ring[j]![1] - ring[i]![1]);
  return Math.abs(sum / 2);
}

/** Centroid of the biggest outer ring (average of its vertices weighted by edge), good enough to place a label. */
export function centroidOf(geometry: Geometry): Position {
  const biggest = polygonsOf(geometry).map((polygon) => polygon[0]!).sort((a, b) => ringArea(b) - ringArea(a))[0]!;
  let area = 0; let cx = 0; let cy = 0;
  for (let i = 0, j = biggest.length - 1; i < biggest.length; j = i++) {
    const cross = biggest[j]![0] * biggest[i]![1] - biggest[i]![0] * biggest[j]![1];
    area += cross; cx += (biggest[j]![0] + biggest[i]![0]) * cross; cy += (biggest[j]![1] + biggest[i]![1]) * cross;
  }
  if (Math.abs(area) < 1e-14) { const first = biggest[0]!; return [first[0], first[1]]; }
  return [cx / (3 * area), cy / (3 * area)];
}

/**
 * A point that is certainly inside: the centroid when it falls inside, otherwise the midpoint between the centroid and a vertex
 * that lands inside (concave shapes), otherwise the first vertex.
 */
export function pointInside(geometry: Geometry): Position {
  const centre = centroidOf(geometry);
  if (containsPoint(geometry, centre[0], centre[1])) return centre;
  const ring = polygonsOf(geometry)[0]![0]!;
  for (const vertex of ring) {
    const mid: Position = [(vertex[0] + centre[0]) / 2, (vertex[1] + centre[1]) / 2];
    if (containsPoint(geometry, mid[0], mid[1])) return mid;
  }
  return ring[0]!;
}

function distanceToSegment(point: Position, from: Position, to: Position): number {
  const dx = to[0] - from[0]; const dy = to[1] - from[1];
  if (dx === 0 && dy === 0) return Math.hypot(point[0] - from[0], point[1] - from[1]);
  const t = Math.max(0, Math.min(1, ((point[0] - from[0]) * dx + (point[1] - from[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(point[0] - (from[0] + t * dx), point[1] - (from[1] + t * dy));
}

function simplifyLine(points: Position[], tolerance: number): Position[] {
  if (points.length <= 2) return points;
  let index = 0; let max = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = distanceToSegment(points[i]!, points[0]!, points[points.length - 1]!);
    if (d > max) { index = i; max = d; }
  }
  if (max <= tolerance) return [points[0]!, points[points.length - 1]!];
  return [...simplifyLine(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplifyLine(points.slice(index), tolerance)];
}

const round6 = (value: number): number => Math.round(value * 1e6) / 1e6;

/** Douglas-Peucker on every ring (tolerance in degrees, 0.00005 is about 5 m), coordinates rounded to 6 decimals; rings that collapse are dropped. */
export function simplifyGeometry(geometry: Geometry, tolerance = 0.00005): Geometry {
  const ring = (points: Ring): Ring | null => {
    const open = points.slice(0, -1);
    const simple = simplifyLine(open, tolerance).map(([lng, lat]) => [round6(lng), round6(lat)] as Position);
    if (simple.length < 3) return null;
    return [...simple, simple[0]!];
  };
  const polygons = polygonsOf(geometry).map((polygon) => {
    const outer = ring(polygon[0]!);
    if (!outer) return null;
    return [outer, ...polygon.slice(1).map(ring).filter((item): item is Ring => item !== null)];
  }).filter((item): item is Ring[] => item !== null);
  if (polygons.length === 0) return geometry;
  return polygons.length === 1 ? { type: 'Polygon', coordinates: polygons[0]! } : { type: 'MultiPolygon', coordinates: polygons };
}

// ---- Cutting one region out of another (Cak Ed, 30 Nov 2026: one point belongs to one region) --------------------------------

type ClipGeom = Position[][][];
const toClip = (geometry: Geometry): ClipGeom => polygonsOf(geometry);
/** Coordinates snapped to a grid, repeated points dropped: the clipper's way out of its rare "unable to complete output ring". */
const snapped = (polygons: ClipGeom, grid: number): ClipGeom => polygons.map((polygon) => polygon.map((ring) => {
  const out: Position[] = [];
  for (const [lng, lat] of ring) { const point: Position = [Math.round(lng / grid) * grid, Math.round(lat / grid) * grid]; const last = out[out.length - 1]; if (!last || last[0] !== point[0] || last[1] !== point[1]) out.push(point); }
  return out;
}).filter((ring) => ring.length >= 4)).filter((polygon) => polygon.length > 0);
/** Runs a clip, retrying on coarser grids (about 0.1 m, then 1 m) when floating point trips the clipper; null when every try fails. */
function clipSafely(run: (subject: ClipGeom, others: ClipGeom[]) => ClipGeom, subject: ClipGeom, others: ClipGeom[]): ClipGeom | null {
  for (const grid of [0, 1e-6, 1e-5]) {
    try { return grid === 0 ? run(subject, others) : run(snapped(subject, grid), others.map((item) => snapped(item, grid))); } catch { /* next grid */ }
  }
  return null;
}
/** Square degrees of a polygon set: outer rings minus holes. */
export function geometryArea(geometry: Geometry | ClipGeom): number {
  const polygons = Array.isArray(geometry) ? geometry : polygonsOf(geometry);
  return polygons.reduce((sum, [outer, ...holes]) => sum + (outer ? ringArea(outer) : 0) - holes.reduce((total, hole) => total + ringArea(hole), 0), 0);
}
/** Pieces thinner than about 1 m² (1e-10 square degrees) are rounding noise from the clipper and are dropped. */
export const MIN_PIECE = 1e-10;
function fromClip(polygons: ClipGeom): Geometry | null {
  const kept = polygons.filter((polygon) => polygon[0] && polygon[0].length >= 4 && geometryArea([polygon]) > MIN_PIECE)
    .map((polygon) => polygon.map((ring) => ring.map(([lng, lat]) => [round6(lng), round6(lat)] as Position)));
  if (kept.length === 0) return null;
  return kept.length === 1 ? { type: 'Polygon', coordinates: kept[0]! } : { type: 'MultiPolygon', coordinates: kept };
}
export const boxesMeet = (a: BBox, b: BBox) => a.minLng <= b.maxLng && b.minLng <= a.maxLng && a.minLat <= b.maxLat && b.minLat <= a.maxLat;

/** The shared area of two shapes in square degrees (0 when they only touch). */
export function overlapArea(a: Geometry, b: Geometry): number {
  if (!boxesMeet(bboxOf(a), bboxOf(b))) return 0;
  const shared = clipSafely((subject, [other]) => clip.intersection(subject, other!), toClip(a), [toClip(b)]);
  return shared ? geometryArea(shared) : 0;
}

/** `a` with every one of `cutters` removed; null when nothing of `a` is left. */
export function subtractGeometry(a: Geometry, cutters: Geometry[]): Geometry | null {
  const box = bboxOf(a);
  const near = cutters.filter((cutter) => boxesMeet(box, bboxOf(cutter)));
  if (near.length === 0) return a;
  const rest = clipSafely((subject, others) => clip.difference(subject, ...others), toClip(a), near.map(toClip));
  return rest ? fromClip(rest) : a;
}

/** Haversine distance in metres. */
export function distanceMeters(a: Position, b: Position): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad; const dLng = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ---- OpenStreetMap relations ------------------------------------------------------------------

export type OverpassMember = { type: string; ref?: number; role?: string; geometry?: { lat: number; lon: number }[] };
export type OverpassElement = { type: string; id: number; tags?: Record<string, string>; members?: OverpassMember[]; bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number } };

const samePoint = (a: Position, b: Position): boolean => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

/** Joins ways end to end into closed rings. Ways that never close are dropped. */
export function assembleRings(ways: Position[][]): Ring[] {
  const pool = ways.filter((way) => way.length >= 2).map((way) => [...way]);
  const rings: Ring[] = [];
  while (pool.length > 0) {
    let chain = pool.shift()!;
    let progress = true;
    while (progress && !samePoint(chain[0]!, chain[chain.length - 1]!)) {
      progress = false;
      for (let i = 0; i < pool.length; i++) {
        const way = pool[i]!;
        const end = chain[chain.length - 1]!; const start = chain[0]!;
        if (samePoint(end, way[0]!)) chain = [...chain, ...way.slice(1)];
        else if (samePoint(end, way[way.length - 1]!)) chain = [...chain, ...[...way].reverse().slice(1)];
        else if (samePoint(start, way[way.length - 1]!)) chain = [...way, ...chain.slice(1)];
        else if (samePoint(start, way[0]!)) chain = [...[...way].reverse(), ...chain.slice(1)];
        else continue;
        pool.splice(i, 1); progress = true; break;
      }
    }
    if (chain.length >= 4 && samePoint(chain[0]!, chain[chain.length - 1]!)) rings.push(chain);
  }
  return rings;
}

/** Builds the (Multi)Polygon of an `out geom` relation, or null when its outer ways do not close into a ring. */
export function relationGeometry(element: OverpassElement): Geometry | null {
  const toWay = (member: OverpassMember): Position[] => (member.geometry ?? []).map((point) => [point.lon, point.lat] as Position);
  const members = (element.members ?? []).filter((member) => member.type === 'way' && member.geometry && member.geometry.length >= 2);
  const outers = assembleRings(members.filter((member) => member.role !== 'inner').map(toWay));
  const inners = assembleRings(members.filter((member) => member.role === 'inner').map(toWay));
  if (outers.length === 0) return null;
  const polygons: Ring[][] = outers.map((outer) => [outer]);
  for (const inner of inners) {
    const host = polygons.find((polygon) => inRing(inner[0]![0], inner[0]![1], polygon[0]!));
    if (host) host.push(inner);
  }
  const candidate: Geometry = polygons.length === 1 ? { type: 'Polygon', coordinates: polygons[0]! } : { type: 'MultiPolygon', coordinates: polygons };
  return isGeometry(candidate) ? candidate : null;
}

/** Metres from a point to the nearest edge of the geometry (0 when inside). Flat projection around the point: fine for a few km. */
export function distanceToGeometryMeters(geometry: Geometry, lng: number, lat: number): number {
  if (containsPoint(geometry, lng, lat)) return 0;
  const mx = 111_320 * Math.cos((lat * Math.PI) / 180);
  const my = 110_540;
  let best = Infinity;
  for (const polygon of polygonsOf(geometry)) {
    for (const ring of polygon) {
      for (let i = 1; i < ring.length; i += 1) {
        const ax = (ring[i - 1]![0] - lng) * mx, ay = (ring[i - 1]![1] - lat) * my;
        const bx = (ring[i]![0] - lng) * mx, by = (ring[i]![1] - lat) * my;
        const dx = bx - ax, dy = by - ay;
        const len = dx * dx + dy * dy;
        const t = len === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len));
        best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
      }
    }
  }
  return best;
}
