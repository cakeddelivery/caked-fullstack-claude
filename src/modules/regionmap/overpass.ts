import { request } from 'node:https';
import { AppError } from '../../shared/errors.js';
import { bboxOf, containsPoint, isGeometry, pointInside, relationGeometry, type BBox, type Geometry, type OverpassElement } from './geo.js';
import type { SourceFeature } from './match.js';

/**
 * Village boundaries of one kabupaten from OpenStreetMap (Overpass API): admin_level 7 are desa and kelurahan, admin_level 6 are
 * kecamatan. The kecamatan of each village is the kecamatan polygon that contains it, because OSM village relations rarely carry it.
 */
const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

/**
 * Kecamatan (admin_level 6) of one kabupaten. The kabupaten area is looked up by exact name (indexed, fast) instead of a regex over
 * every area name, which made the public servers answer 502/504. "Kabupaten X" and "Kota X" both count, OSM uses either.
 */
export function overpassQuery(kabupaten: string, level: 6 | 7 = 6): string {
  const name = kabupaten.replace(/[^A-Za-z .'-]/g, '').trim();
  if (name.length < 3) throw new AppError(400, 'VALIDATION_ERROR', 'Nama kabupaten tidak valid.');
  const areas = [name, 'Kabupaten ' + name, 'Kota ' + name].map((label) => 'area["boundary"="administrative"]["admin_level"="5"]["name"="' + label + '"];').join('');
  // Kecamatan come as names only: with their shapes a big kabupaten (Lamongan, 27 kecamatan) made the server stop halfway and send
  // only the first few (3 of 27). Each kecamatan's shape comes with its own villages instead.
  return '[out:json][timeout:180];(' + areas + ')->.k;relation(area.k)["boundary"="administrative"]["admin_level"="' + level + '"];' + (level === 6 ? 'out tags;' : 'out geom;');
}

/** One kecamatan (admin_level 6) of a kabupaten by name, tags only: used to look a single region up again. */
export function kecamatanQuery(kabupaten: string, kecamatan: string): string {
  const kab = kabupaten.replace(/[^A-Za-z .'-]/g, '').trim();
  const kec = kecamatan.replace(/^\s*(?:kec(?:amatan)?\.?\s+)/i, '').replace(/[^A-Za-z '-]/g, '').trim();
  if (kab.length < 3 || kec.length < 3) throw new AppError(400, 'VALIDATION_ERROR', 'Nama kecamatan atau kabupaten tidak valid.');
  const areas = [kab, 'Kabupaten ' + kab, 'Kota ' + kab].map((label) => 'area["boundary"="administrative"]["admin_level"="5"]["name"="' + label + '"];').join('');
  return '[out:json][timeout:120];(' + areas + ')->.k;relation(area.k)["boundary"="administrative"]["admin_level"="6"]["name"~"^(Kecamatan )?' + kec + '$",i];out tags;';
}

/** Desa or kecamatan of the given kabupaten whose name is this name (with or without "Desa", "Kelurahan", "Kecamatan"): for a new region. */
export function nameSearchQuery(kabupaten: readonly string[], name: string): string {
  const clean = name.replace(/^\s*(?:desa|kelurahan|kel\.?|kecamatan|kec\.?)\s+/i, '').replace(/[^A-Za-z '-]/g, '').trim();
  const kabs = kabupaten.map((item) => item.replace(/[^A-Za-z .'-]/g, '').trim()).filter((item) => item.length >= 3).slice(0, 12);
  if (clean.length < 3 || kabs.length === 0) throw new AppError(400, 'VALIDATION_ERROR', 'Nama region atau kabupaten tidak valid.');
  const areas = kabs.flatMap((kab) => [kab, 'Kabupaten ' + kab, 'Kota ' + kab]).map((label) => 'area["boundary"="administrative"]["admin_level"="5"]["name"="' + label + '"];').join('');
  return '[out:json][timeout:120];(' + areas + ')->.k;relation(area.k)["boundary"="administrative"]["admin_level"~"^(6|7)$"]["name"~"^((Desa|Kelurahan|Kecamatan) )?' + clean + '$",i];out geom;';
}

/** The bounding box of a kabupaten relation: available even when the server's area for it is incomplete. */
export function kabupatenBoundsQuery(kabupaten: string): string {
  const name = kabupaten.replace(/[^A-Za-z .'-]/g, '').trim();
  if (name.length < 3) throw new AppError(400, 'VALIDATION_ERROR', 'Nama kabupaten tidak valid.');
  const rels = [name, 'Kabupaten ' + name, 'Kota ' + name].map((label) => 'rel["boundary"="administrative"]["admin_level"="5"]["name"="' + label + '"];').join('');
  return '[out:json][timeout:60];(' + rels + ');out bb;';
}

/**
 * Kecamatan by name inside a box (Lamongan, 23 Nov 2026: the server's area for the kabupaten held only 3 of its 27 kecamatan, so
 * kecamatan that Master Ongkir names but the area query missed are looked up by name within the kabupaten's box).
 */
export function kecamatanInBoxQuery(names: readonly string[], box: { minlat: number; minlon: number; maxlat: number; maxlon: number }): string {
  const clean = [...new Set(names.map((item) => item.replace(/^\s*(?:kec(?:amatan)?\.?\s+)/i, '').replace(/[^A-Za-z '-]/g, '').trim()).filter((item) => item.length >= 3))].slice(0, 60);
  if (clean.length === 0 || ![box.minlat, box.minlon, box.maxlat, box.maxlon].every(Number.isFinite)) throw new AppError(400, 'VALIDATION_ERROR', 'Nama kecamatan tidak valid.');
  const pad = 0.02;
  const bbox = [box.minlat - pad, box.minlon - pad, box.maxlat + pad, box.maxlon + pad].map((value) => value.toFixed(5)).join(',');
  return '[out:json][timeout:120];relation["boundary"="administrative"]["admin_level"="6"]["name"~"^(Kecamatan )?(' + clean.join('|') + ')$",i](' + bbox + ');out tags;';
}

/** Desa and kelurahan by name inside a box: the last pass for regions the kecamatan-by-kecamatan import did not map. */
export function desaInBoxQuery(names: readonly string[], box: { minlat: number; minlon: number; maxlat: number; maxlon: number }): string {
  const clean = [...new Set(names.map((item) => item.replace(/^\s*(?:desa|kelurahan|kel\.?|ds\.?)\s+/i, '').replace(/[^A-Za-z '-]/g, '').trim()).filter((item) => item.length >= 3))].slice(0, 40);
  if (clean.length === 0 || ![box.minlat, box.minlon, box.maxlat, box.maxlon].every(Number.isFinite)) throw new AppError(400, 'VALIDATION_ERROR', 'Nama desa tidak valid.');
  const pad = 0.02;
  const bbox = [box.minlat - pad, box.minlon - pad, box.maxlat + pad, box.maxlon + pad].map((value) => value.toFixed(5)).join(',');
  return '[out:json][timeout:180];relation["boundary"="administrative"]["admin_level"="7"]["name"~"^((Desa|Kelurahan) )?(' + clean.join('|') + ')$",i](' + bbox + ');out geom;';
}

/** Desa and kelurahan (admin_level 7) inside one kecamatan relation: small requests the public servers answer quickly. */
export function villagesQuery(kecamatanRelationId: number): string {
  if (!Number.isSafeInteger(kecamatanRelationId) || kecamatanRelationId <= 0) throw new AppError(400, 'VALIDATION_ERROR', 'Kecamatan tidak valid.');
  return '[out:json][timeout:180];rel(' + kecamatanRelationId + ')->.r;.r map_to_area->.c;(.r;relation(area.c)["boundary"="administrative"]["admin_level"="7"];);out geom;';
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

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export type FetchOptions = { rounds?: number; wait?: (ms: number) => Promise<void>; onWait?: (ms: number, reason: string) => void };

/**
 * Asks each server in turn. Public Overpass servers are often busy (429, 502, 504, "timed out"), so after a round where every server
 * failed it waits (15 s, then 45 s) and tries again before giving up.
 */
export async function fetchOverpass(query: string, fetcher: Fetcher = httpsFetcher, endpoints: readonly string[] = ENDPOINTS, options: FetchOptions = {}): Promise<OverpassElement[]> {
  const rounds = options.rounds ?? 3; const wait = options.wait ?? sleep;
  let failures: string[] = [];
  for (let round = 0; round < rounds; round++) {
    if (round > 0) { const ms = 15_000 * (2 * round - 1); options.onWait?.(ms, failures.join('; ')); await wait(ms); options.onWait?.(0, ''); }
    failures = [];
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
        // A server that runs out of time or memory still sends what it had: a partial list must never pass as the whole list.
        if (body.remark && (!body.elements?.length || /runtime error|timed out|out of memory/i.test(body.remark))) { failures.push(host + ': ' + body.remark.slice(0, 120)); continue; }
        return body.elements ?? [];
      } catch (error) {
        failures.push(host + ': ' + (error instanceof Error && error.name === 'AbortError' ? 'terlalu lama menjawab' : reasonOf(error)));
      } finally { clearTimeout(timer); }
    }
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

/**
 * The villages of one kecamatan from a villagesQuery answer (the kecamatan shape plus every village touching it). A border village of a
 * neighbour is left out: it is read with its own kecamatan. Without a usable kecamatan shape every village counts as inside.
 */
export function villagesOfKecamatan(elements: readonly OverpassElement[], kabupaten: string, kecamatan: string): { features: SourceFeature[]; skipped: number } {
  const result = featuresFromOverpass(elements, kabupaten);
  if (result.kecamatan === 0) return { features: result.features.map((feature) => ({ ...feature, kecamatan })), skipped: result.skipped };
  const inside = result.features.filter((feature) => feature.kecamatan !== null);
  return { features: inside.map((feature) => ({ ...feature, kecamatan })), skipped: result.skipped + result.features.length - inside.length };
}
