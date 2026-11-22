import { AppError } from '../../shared/errors.js';
import { bboxOf, containsPoint, isGeometry, pointInside, relationGeometry, type BBox, type Geometry, type OverpassElement } from './geo.js';
import type { SourceFeature } from './match.js';

/**
 * Village boundaries of one kabupaten from OpenStreetMap (Overpass API): admin_level 7 are desa and kelurahan, admin_level 6 are
 * kecamatan. The kecamatan of each village is the kecamatan polygon that contains it, because OSM village relations rarely carry it.
 */
const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

export function overpassQuery(kabupaten: string): string {
  const name = kabupaten.replace(/[^A-Za-z .'-]/g, '').trim();
  if (name.length < 3) throw new AppError(400, 'VALIDATION_ERROR', 'Nama kabupaten tidak valid.');
  return '[out:json][timeout:240];area["boundary"="administrative"]["admin_level"="5"]["name"~"^(Kabupaten |Kota )?' + name + '$",i]->.k;'
    + '(relation(area.k)["boundary"="administrative"]["admin_level"="6"];relation(area.k)["boundary"="administrative"]["admin_level"="7"];);out geom;';
}

type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export async function fetchOverpass(query: string, fetcher: Fetcher = fetch as unknown as Fetcher, endpoints: readonly string[] = ENDPOINTS): Promise<OverpassElement[]> {
  let failure = 'Server data peta tidak menjawab.';
  for (const url of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 280_000);
    try {
      const response = await fetcher(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'cak-ed-region-import/1.0' }, body: 'data=' + encodeURIComponent(query), signal: controller.signal });
      if (!response.ok) { failure = 'Server data peta menolak permintaan (' + response.status + ').'; continue; }
      const body = (await response.json()) as { elements?: OverpassElement[] };
      return body.elements ?? [];
    } catch (error) {
      failure = error instanceof Error && error.name === 'AbortError' ? 'Server data peta terlalu lama menjawab.' : 'Server data peta tidak bisa dihubungi.';
    } finally { clearTimeout(timer); }
  }
  throw new AppError(502, 'REGION_SOURCE_UNAVAILABLE', failure + ' Coba lagi nanti, atau unggah berkas GeoJSON batas desa.');
}

/** Turns the relations of one kabupaten into desa features with their kecamatan. */
export function featuresFromOverpass(elements: readonly OverpassElement[], kabupaten: string): { features: SourceFeature[]; kecamatan: number; skipped: number } {
  const kecamatan: { name: string; geometry: Geometry; box: BBox }[] = [];
  const villages: { element: OverpassElement; geometry: Geometry }[] = [];
  let skipped = 0;
  for (const element of elements) {
    if (element.type !== 'relation' || !element.tags?.['name']) { skipped++; continue; }
    const geometry = relationGeometry(element);
    if (!geometry || !isGeometry(geometry)) { skipped++; continue; }
    if (element.tags['admin_level'] === '6') kecamatan.push({ name: element.tags['name'], geometry, box: bboxOf(geometry) });
    else if (element.tags['admin_level'] === '7') villages.push({ element, geometry });
  }
  const features = villages.map(({ element, geometry }): SourceFeature => {
    const [lng, lat] = pointInside(geometry);
    const host = kecamatan.find((item) => lng >= item.box.minLng && lng <= item.box.maxLng && lat >= item.box.minLat && lat <= item.box.maxLat && containsPoint(item.geometry, lng, lat));
    return { id: 'osm-relation-' + element.id, name: element.tags!['name']!, kecamatan: host?.name ?? null, kabupaten, geometry };
  });
  return { features, kecamatan: kecamatan.length, skipped };
}
