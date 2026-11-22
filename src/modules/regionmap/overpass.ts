import { request } from 'node:https';
import { AppError } from '../../shared/errors.js';
import { bboxOf, containsPoint, isGeometry, pointInside, relationGeometry, type BBox, type Geometry, type OverpassElement } from './geo.js';
import type { SourceFeature } from './match.js';

/**
 * Village boundaries of one kabupaten from OpenStreetMap (Overpass API): admin_level 7 are desa and kelurahan, admin_level 6 are
 * kecamatan. The kecamatan of each village is the kecamatan polygon that contains it, because OSM village relations rarely carry it.
 */
const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

/** One request per admin level (6 = kecamatan, 7 = desa and kelurahan) keeps each answer small enough for the public servers. */
export function overpassQuery(kabupaten: string, level: 6 | 7 = 7): string {
  const name = kabupaten.replace(/[^A-Za-z .'-]/g, '').trim();
  if (name.length < 3) throw new AppError(400, 'VALIDATION_ERROR', 'Nama kabupaten tidak valid.');
  return '[out:json][timeout:240][maxsize:1073741824];area["boundary"="administrative"]["admin_level"="5"]["name"~"^(Kabupaten |Kota )?' + name + '$",i]->.k;'
    + 'relation(area.k)["boundary"="administrative"]["admin_level"="' + level + '"];out geom;';
}

type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

/**
 * Default transport: node:https forced to IPv4 with a patient timeout: Overpass computes a whole kabupaten before it sends the first byte, so the socket may stay silent for minutes. The global fetch (undici) gives up connecting after 10 s,
 * which is too short for a VPS whose IPv6 route to the public Overpass servers is broken or slow.
 */
export const httpsFetcher: Fetcher = (url, init) => new Promise((resolve, reject) => {
  const req = request(url, { method: init.method, headers: { ...init.headers, 'content-length': String(Buffer.byteLength(init.body)) }, family: 4, timeout: 290_000, signal: init.signal }, (res) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('error', reject);
    res.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const status = res.statusCode ?? 0;
      resolve({ ok: status >= 200 && status < 300, status, text: async () => text });
    });
  });
  req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
  req.on('error', reject);
  req.end(init.body);
});

/** The reason a request failed, short enough to show on screen: the network error code when there is one (ENOTFOUND, ECONNREFUSED ...). */
function reasonOf(error: unknown): string {
  const cause = (error as { cause?: { code?: string; message?: string } } | null)?.cause;
  const own = error instanceof Error ? error.message : String(error);
  return cause?.code ?? cause?.message ?? own;
}

export async function fetchOverpass(query: string, fetcher: Fetcher = httpsFetcher, endpoints: readonly string[] = ENDPOINTS): Promise<OverpassElement[]> {
  const failures: string[] = [];
  for (const url of endpoints) {
    const host = new URL(url).host;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 280_000);
    try {
      const response = await fetcher(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'cak-ed-region-import/1.0', accept: 'application/json' }, body: 'data=' + encodeURIComponent(query), signal: controller.signal });
      const text = await response.text();
      if (!response.ok) { failures.push(host + ': menolak permintaan (' + response.status + ')'); continue; }
      let body: { elements?: OverpassElement[]; remark?: string };
      try { body = JSON.parse(text) as { elements?: OverpassElement[]; remark?: string }; } catch { failures.push(host + ': jawaban bukan JSON ("' + text.slice(0, 80).replace(/\s+/g, ' ') + '")'); continue; }
      if (body.remark && !body.elements?.length) { failures.push(host + ': ' + body.remark.slice(0, 120)); continue; }
      return body.elements ?? [];
    } catch (error) {
      failures.push(host + ': ' + (error instanceof Error && error.name === 'AbortError' ? 'terlalu lama menjawab' : reasonOf(error)));
    } finally { clearTimeout(timer); }
  }
  throw new AppError(502, 'REGION_SOURCE_UNAVAILABLE', 'Server data peta gagal (' + failures.join('; ') + '). Coba lagi nanti, atau unggah berkas GeoJSON batas desa.');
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
