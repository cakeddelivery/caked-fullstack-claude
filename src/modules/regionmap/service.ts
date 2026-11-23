import { and, asc, count, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { appSettings, areas, regionBoundaries, setupCharges } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { bboxOf, containsPoint, isGeometry, ringArea, polygonsOf, simplifyGeometry, type Geometry } from './geo.js';
import { fold, kabupatenGroups, matchRegions, parseRegionName, type RegionRef, type SourceFeature } from './match.js';
import { fetchOverpass, featuresFromOverpass, overpassQuery, villagesQuery, type FetchOptions } from './overpass.js';
import type { OverpassElement } from './geo.js';

/**
 * Peta Region (Cak Ed, 22 Nov 2026, poin 26). The Owner never maps thousands of regions by hand: boundaries are imported from open data and
 * matched by name; only plausible-but-uncertain matches (PENDING) and regions with no boundary need the Owner.
 */
export type ImportSummary = { regions: number; exact: number; auto_fuzzy: number; pending: number; not_found: number; kept: number; features: number; skipped: number; source: string };
/** Per kabupaten, so the Owner sees the import moving: kecamatan fetched out of all, villages found, regions mapped. */
export type KabupatenProgress = { name: string; regions: number; status: 'waiting' | 'running' | 'done' | 'partial' | 'failed'; kecamatan_total: number; kecamatan_done: number; kecamatan_skipped: number; desa: number; mapped: number; current: string | null; note: string | null };
export type ImportProgress = { kabupaten: KabupatenProgress[]; no_kabupaten: number; busy: string | null; busy_until: string | null };
export type ImportJob = { status: 'idle' | 'running' | 'done' | 'failed'; started_at: string | null; finished_at: string | null; message: string; summary: ImportSummary | null; progress?: ImportProgress | null };

type RegionRow = RegionRef & { areaId: string; tariffLamkot: boolean };
let job: ImportJob = { status: 'idle', started_at: null, finished_at: null, message: 'Belum pernah dijalankan.', summary: null };
export const importJob = (): ImportJob => job;
export const resetImportJob = (): void => { job = { status: 'idle', started_at: null, finished_at: null, message: 'Belum pernah dijalankan.', summary: null }; };

/** Every active Master Ongkir region, once per area and region key (the same Desa can carry a LAMKOT and a NO LAMKOT tariff). */
export async function listRegions(db: Database): Promise<RegionRow[]> {
  const rows = await db.select({ areaId: setupCharges.areaId, key: setupCharges.regionKey, name: sql<string>`min(${setupCharges.regionName})`, lamkot: sql<boolean>`bool_or(${setupCharges.tariffType} = 'LAMKOT')` })
    .from(setupCharges).where(and(eq(setupCharges.status, 'ACTIVE'), isNull(setupCharges.deletedAt))).groupBy(setupCharges.areaId, setupCharges.regionKey);
  return rows.map((row) => ({ areaId: row.areaId, key: row.key, name: row.name, tariffLamkot: row.lamkot }));
}

const box = (geometry: Geometry) => { const b = bboxOf(geometry); return { minLng: b.minLng, minLat: b.minLat, maxLng: b.maxLng, maxLat: b.maxLat }; };

/** Matches the features to the regions and stores the result. Rows the Owner already reviewed, drew, or rejected are never touched. */
/**
 * `incremental` is the step-by-step OSM import: only the given regions are matched, a region with no match keeps what it has, and an
 * earlier unreviewed match is only replaced by one at least as sure. A whole-file upload replaces every unreviewed row.
 */
export async function applyMatches(db: Database, actorId: string | null, features: SourceFeature[], source: 'OSM' | 'UPLOAD', skipped: number, requestId: string, options: { regions?: RegionRow[]; incremental?: boolean } = {}): Promise<ImportSummary> {
  const regions = options.regions ?? await listRegions(db);
  const incremental = options.incremental === true;
  const existing = await db.select({ areaId: regionBoundaries.areaId, key: regionBoundaries.regionKey, status: regionBoundaries.status, reviewedBy: regionBoundaries.reviewedBy, source: regionBoundaries.source, confidence: regionBoundaries.confidence })
    .from(regionBoundaries).where(isNull(regionBoundaries.deletedAt));
  const locked = new Set<string>();
  const current = new Map<string, number>();
  for (const row of existing) { if (row.reviewedBy || row.source === 'MANUAL' || row.status === 'REJECTED') locked.add(row.areaId + '|' + row.key); current.set(row.areaId + '|' + row.key, row.confidence); }
  const results = matchRegions(regions, features);
  const byKey = new Map(regions.map((region) => [region.areaId + '|' + region.key, region]));
  const summary: ImportSummary = { regions: regions.length, exact: 0, auto_fuzzy: 0, pending: 0, not_found: 0, kept: 0, features: features.length, skipped, source };
  const inserts: (typeof regionBoundaries.$inferInsert)[] = [];
  const replace: string[] = [];
  // Regions are matched by key only; the area of each region row decides where the boundary is stored.
  const seen = new Set<string>();
  results.forEach((result, index) => {
    const region = regions[index]!;
    const id = region.areaId + '|' + region.key;
    if (seen.has(id)) return; seen.add(id);
    const lock = locked.has(id);
    if (lock) { summary.kept++; return; }
    if (result.kind === 'NONE' || !result.feature) { summary.not_found++; if (!incremental) replace.push(id); return; }
    if (incremental && (current.get(id) ?? -1) >= result.confidence) { summary.kept++; return; }
    const active = result.kind === 'EXACT' || result.kind === 'AUTO_FUZZY';
    if (result.kind === 'EXACT') summary.exact++; else if (result.kind === 'AUTO_FUZZY') summary.auto_fuzzy++; else summary.pending++;
    const geometry = simplifyGeometry(result.feature.geometry);
    replace.push(id);
    inserts.push({ areaId: region.areaId, regionKey: region.key, regionName: byKey.get(id)!.name, geometry, ...box(geometry), status: active ? 'ACTIVE' : 'PENDING', source, matchType: result.kind, confidence: result.confidence, sourceName: result.feature.name, sourceRef: result.feature.id, note: result.reason });
  });
  await db.transaction(async (tx) => {
    // Rows created by an earlier import are replaced by this run's result (or removed when the region no longer matches).
    for (let start = 0; start < replace.length; start += 300) {
      const keys = replace.slice(start, start + 300).map((entry) => entry.split('|'));
      await tx.update(regionBoundaries).set({ deletedAt: new Date() }).where(and(isNull(regionBoundaries.deletedAt), isNull(regionBoundaries.reviewedBy), sql`(${regionBoundaries.areaId}, ${regionBoundaries.regionKey}) in (${sql.join(keys.map(([area, key]) => sql`(${area}::uuid, ${key})`), sql`, `)})`));
    }
    for (let start = 0; start < inserts.length; start += 100) await tx.insert(regionBoundaries).values(inserts.slice(start, start + 100));
    await writeAudit(tx, { correlationId: requestId, actorId, action: 'regionmap.imported', entityType: 'region_boundary', entityId: null, after: summary });
  });
  return summary;
}

/** Starts the OpenStreetMap import in the background; one run at a time. */
const PROGRESS_KEY = 'regionmap.osm_progress';
const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
type Progress = { done: Record<string, number[]> };
async function readProgress(db: Database): Promise<Progress> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, PROGRESS_KEY));
  const value = row?.value as Progress | undefined;
  return value && typeof value.done === 'object' && value.done ? value : { done: {} };
}
async function writeProgress(db: Database, progress: Progress, actorId: string): Promise<void> {
  await db.insert(appSettings).values({ key: PROGRESS_KEY, value: progress, updatedBy: actorId }).onConflictDoUpdate({ target: appSettings.key, set: { value: progress, updatedBy: actorId, updatedAt: new Date() } });
}
const addSummary = (total: ImportSummary, part: ImportSummary): ImportSummary => ({ ...total, exact: total.exact + part.exact, auto_fuzzy: total.auto_fuzzy + part.auto_fuzzy, pending: total.pending + part.pending, kept: total.kept + part.kept, features: total.features + part.features, skipped: total.skipped + part.skipped });

/**
 * Starts the OpenStreetMap import in the background; one run at a time. Each kecamatan is matched and stored as soon as it arrives, and
 * remembered, so a run that stops halfway (busy server, restart) continues where it stopped. `restart` forgets that and fetches all again.
 */
export function startOsmImport(db: Database, actorId: string, kabupaten: string[] | undefined, requestId: string, fetcher?: Parameters<typeof fetchOverpass>[1], options: FetchOptions & { pause?: number; restart?: boolean } = {}): ImportJob {
  if (job.status === 'running') throw new AppError(409, 'IMPORT_RUNNING', 'Impor sedang berjalan. Tunggu sampai selesai.');
  job = { status: 'running', started_at: new Date().toISOString(), finished_at: null, message: 'Menyiapkan daftar kabupaten.', summary: null };
  const pause = options.pause ?? 1_000;
  const fetchOptions: FetchOptions = { ...options };
  const get = async (query: string) => {
    const elements = await fetchOverpass(query, fetcher, undefined, fetchOptions);
    if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
    return elements;
  };
  void (async () => {
    try {
      const regions = await listRegions(db);
      const { groups: found, missing } = kabupatenGroups(regions);
      const groups = kabupaten?.length ? kabupaten.map((name) => found.find((group) => group.keys.includes(fold(name))) ?? { label: name, count: 0, keys: [fold(name)] }) : found;
      if (groups.length === 0) throw new AppError(422, 'NO_KABUPATEN', 'Nama kabupaten tidak terbaca dari nama region. Isi nama kabupaten lalu ulangi.');
      const rows: KabupatenProgress[] = groups.map((group) => ({ name: group.label, regions: group.count, status: 'waiting', kecamatan_total: 0, kecamatan_done: 0, kecamatan_skipped: 0, desa: 0, mapped: 0, current: null, note: null }));
      const progressView: ImportProgress = { kabupaten: rows, no_kabupaten: missing, busy: null, busy_until: null };
      const show = (message: string) => { job = { ...job, message, progress: { ...progressView, kabupaten: rows.map((row) => ({ ...row })) } }; };
      fetchOptions.onWait = (ms, reason) => {
        progressView.busy = ms > 0 ? reason : null;
        progressView.busy_until = ms > 0 ? new Date(Date.now() + ms).toISOString() : null;
        show(job.message);
      };
      show('Menyiapkan ' + groups.length + ' kabupaten.');
      const progress: Progress = options.restart ? { done: {} } : await readProgress(db);
      if (options.restart) await writeProgress(db, progress, actorId);
      let total: ImportSummary = { regions: regions.length, exact: 0, auto_fuzzy: 0, pending: 0, not_found: 0, kept: 0, features: 0, skipped: 0, source: 'OSM' };
      const failed: string[] = []; let reused = 0; let fetched = 0;
      const knownKecamatan = new Map<string, string>();
      for (const [index, group] of groups.entries()) {
        const row = rows[index]!; const name = group.label;
        const step = 'Kabupaten ' + (index + 1) + ' dari ' + groups.length + ': ' + name;
        const keys = new Set(group.keys);
        const ownRegions = regions.filter((region) => keys.has(fold(parseRegionName(region.name).kabupaten ?? '')));
        row.status = 'running'; row.current = 'daftar kecamatan';
        show(step + ', mengambil daftar kecamatan.');
        // A name used by only a few regions that is a kecamatan of a kabupaten already read is a typo in Master Ongkir, not a kabupaten.
        const asKecamatan = group.count <= 3 ? knownKecamatan.get(fold(name)) : undefined;
        if (asKecamatan) { row.status = 'failed'; row.current = null; row.note = 'Ini nama kecamatan di ' + asKecamatan + ', bukan kabupaten. Perbaiki nama region di Master Ongkir menjadi Desa, Kecamatan, Kabupaten.'; show(step + ' dilewati.'); continue; }
        let kecamatan: OverpassElement[] = [];
        let relations: OverpassElement[] = [];
        let lastError: string | null = null;
        // The public server sometimes answers an empty list for a kabupaten it answered a minute ago (one of its back ends is behind),
        // so an empty answer is asked again before the kabupaten is called missing.
        for (let attempt = 0; attempt < 3 && relations.length === 0; attempt++) {
          if (attempt > 0) { const ms = attempt === 1 ? 20_000 : 60_000; fetchOptions.onWait?.(ms, 'jawaban kosong untuk ' + name); await (options.wait ?? sleepMs)(ms); fetchOptions.onWait?.(0, ''); }
          try { kecamatan = await get(overpassQuery(name, 6)); lastError = null; } catch (error) { lastError = error instanceof Error ? error.message.slice(0, 160) : 'Gagal'; continue; }
          relations = kecamatan.filter((element) => element.type === 'relation' && element.tags?.['admin_level'] === '6');
        }
        if (relations.length === 0) {
          row.status = 'failed'; row.current = null;
          row.note = lastError ?? (group.count <= 3 ? 'Tidak ada kabupaten bernama ini. Kemungkinan salah tulis di Master Ongkir.' : 'Server peta belum memberi daftar kecamatan. Tekan Impor lagi nanti, yang sudah tersimpan dilewati.');
          failed.push(name); show(step + ' gagal.'); continue;
        }
        for (const relation of relations) if (relation.tags?.['name']) knownKecamatan.set(fold(relation.tags['name']), name);
        row.kecamatan_total = relations.length;
        const key = fold(name);
        const done = new Set(progress.done[key] ?? []);
        for (const [position, relation] of relations.entries()) {
          if (done.has(relation.id)) { reused++; row.kecamatan_skipped++; row.kecamatan_done++; continue; }
          const kecName = relation.tags?.['name'] ?? String(relation.id);
          row.current = 'Kec. ' + kecName;
          show(step + ', kecamatan ' + (position + 1) + ' dari ' + relations.length + ' (' + kecName + ').');
          let villages: OverpassElement[];
          try { villages = await get(villagesQuery(relation.id)); } catch { failed.push('Kec. ' + kecName + ', ' + name); row.note = 'Belum terambil: Kec. ' + kecName; continue; }
          // The kecamatan polygons tell which kecamatan each village belongs to; a border village of a neighbour is matched once there.
          const features = featuresFromOverpass([...kecamatan, ...villages], name);
          if (features.features.length > 0 && ownRegions.length > 0) {
            const part = await applyMatches(db, actorId, features.features, 'OSM', features.skipped, requestId, { regions: ownRegions, incremental: true });
            total = addSummary(total, part);
            row.mapped += part.exact + part.auto_fuzzy + part.pending;
          }
          row.desa += features.features.length; row.kecamatan_done++;
          done.add(relation.id); fetched++;
          progress.done[key] = [...done];
          await writeProgress(db, progress, actorId);
        }
        row.current = null;
        row.status = row.kecamatan_done === row.kecamatan_total ? 'done' : 'partial';
        show(step + ' selesai.');
      }
      progressView.busy = null; progressView.busy_until = null;
      if (fetched === 0 && reused === 0) throw new AppError(422, 'NO_BOUNDARIES', failed.length ? 'Server data peta sedang sibuk, belum ada batas desa yang terambil (' + failed.slice(0, 5).join('; ') + '). Coba lagi beberapa menit lagi.' : 'Data publik tidak memuat batas desa untuk ' + groups.map((group) => group.label).join(', ') + '. Coba unggah berkas GeoJSON.');
      const status = await summary(db);
      total = { ...total, not_found: status.not_found };
      const skippedNote = reused ? ' ' + reused + ' kecamatan sudah ada dari impor sebelumnya, dilewati.' : '';
      const note = failed.length ? ' Belum terambil: ' + failed.slice(0, 8).join('; ') + (failed.length > 8 ? ' dan ' + (failed.length - 8) + ' lainnya' : '') + '. Tekan Impor lagi untuk melengkapi, yang sudah ada dilewati.' : '';
      job = { status: 'done', started_at: job.started_at, finished_at: new Date().toISOString(), message: 'Selesai.' + skippedNote + note, summary: total, progress: { ...progressView, kabupaten: rows } };
    } catch (error) {
      job = { status: 'failed', started_at: job.started_at, finished_at: new Date().toISOString(), message: (error instanceof AppError || error instanceof Error ? error.message : 'Impor gagal.') + ' Hasil yang sudah terambil tetap tersimpan.', summary: null, progress: job.progress ?? null };
    }
  })();
  return job;
}

// ---- Carry the result from staging to production ---------------------------------------------------------------------------
/**
 * The import is slow (public servers, one kecamatan at a time), so the Owner finishes it on staging and carries the result to production
 * as one file. Rows are matched by region key and area name, never by database id, because staging and production ids differ.
 */
export const EXPORT_FORMAT = 'cak-ed-region-map';
export type ExportItem = { area: string; region_key: string; region_name: string; status: string; source: string; match_type: string; confidence: number; source_name: string | null; source_ref: string | null; note: string | null; reviewed: boolean; geometry: Geometry };

export async function exportBoundaries(db: Database) {
  const rows = await db.select({ row: regionBoundaries, area: areas.name }).from(regionBoundaries).innerJoin(areas, eq(areas.id, regionBoundaries.areaId))
    .where(isNull(regionBoundaries.deletedAt)).orderBy(asc(regionBoundaries.regionName));
  const items: ExportItem[] = rows.map(({ row, area }) => ({ area, region_key: row.regionKey, region_name: row.regionName, status: row.status, source: row.source, match_type: row.matchType, confidence: row.confidence, source_name: row.sourceName, source_ref: row.sourceRef, note: row.note, reviewed: row.reviewedBy !== null, geometry: row.geometry }));
  return { format: EXPORT_FORMAT, version: 1, exported_at: new Date().toISOString(), count: items.length, items };
}

export type CarrySummary = { items: number; applied: number; reviewed: number; kept: number; unknown: number; invalid: number };
const STATUSES = new Set(['ACTIVE', 'PENDING', 'REJECTED']); const SOURCES = new Set(['OSM', 'UPLOAD', 'MANUAL']); const MATCHES = new Set(['EXACT', 'AUTO_FUZZY', 'PENDING', 'MANUAL']);

/** Applies an exported file. Rows the Owner already decided here are kept; the Owner's decisions in the file stay decided. */
export async function importExported(db: Database, actorId: string, body: unknown, requestId: string): Promise<CarrySummary> {
  const file = body as { format?: unknown; items?: unknown } | null;
  if (!file || file.format !== EXPORT_FORMAT || !Array.isArray(file.items)) throw new AppError(422, 'INVALID_EXPORT', 'Berkas bukan hasil Ekspor Peta Region. Gunakan tombol Ekspor Hasil di staging.');
  const regions = await listRegions(db);
  const areaRows = await db.select({ id: areas.id, name: areas.name }).from(areas);
  const areaName = new Map(areaRows.map((row) => [row.id, row.name.trim().toLowerCase()]));
  // Region key alone when it is unique here, otherwise region key plus area name.
  const byKey = new Map<string, RegionRow[]>();
  for (const region of regions) byKey.set(region.key, [...(byKey.get(region.key) ?? []), region]);
  const existing = await db.select({ areaId: regionBoundaries.areaId, key: regionBoundaries.regionKey, status: regionBoundaries.status, reviewedBy: regionBoundaries.reviewedBy, source: regionBoundaries.source })
    .from(regionBoundaries).where(isNull(regionBoundaries.deletedAt));
  const locked = new Set(existing.filter((row) => row.reviewedBy || row.source === 'MANUAL' || row.status === 'REJECTED').map((row) => row.areaId + '|' + row.key));
  const summary: CarrySummary = { items: file.items.length, applied: 0, reviewed: 0, kept: 0, unknown: 0, invalid: 0 };
  const inserts: (typeof regionBoundaries.$inferInsert)[] = []; const replace: string[] = []; const seen = new Set<string>();
  const now = new Date();
  for (const raw of file.items as Partial<ExportItem>[]) {
    if (!raw || typeof raw.region_key !== 'string' || !STATUSES.has(String(raw.status)) || !SOURCES.has(String(raw.source)) || !MATCHES.has(String(raw.match_type)) || !isGeometry(raw.geometry)) { summary.invalid++; continue; }
    const candidates = byKey.get(raw.region_key) ?? [];
    const region = candidates.length === 1 ? candidates[0] : candidates.find((item) => areaName.get(item.areaId) === String(raw.area ?? '').trim().toLowerCase());
    if (!region) { summary.unknown++; continue; }
    const id = region.areaId + '|' + region.key;
    if (seen.has(id)) continue; seen.add(id);
    if (locked.has(id)) { summary.kept++; continue; }
    const geometry = raw.geometry as Geometry;
    const reviewed = raw.reviewed === true;
    replace.push(id);
    inserts.push({ areaId: region.areaId, regionKey: region.key, regionName: region.name, geometry, ...box(geometry), status: raw.status!, source: raw.source!, matchType: raw.match_type!, confidence: Math.max(0, Math.min(100, Math.round(Number(raw.confidence) || 0))),
      sourceName: typeof raw.source_name === 'string' ? raw.source_name.slice(0, 200) : null, sourceRef: typeof raw.source_ref === 'string' ? raw.source_ref.slice(0, 200) : null, note: typeof raw.note === 'string' ? raw.note.slice(0, 500) : null,
      reviewedBy: reviewed ? actorId : null, reviewedAt: reviewed ? now : null });
    summary.applied++; if (reviewed) summary.reviewed++;
  }
  await db.transaction(async (tx) => {
    for (let start = 0; start < replace.length; start += 300) {
      const keys = replace.slice(start, start + 300).map((entry) => entry.split('|'));
      await tx.update(regionBoundaries).set({ deletedAt: now }).where(and(isNull(regionBoundaries.deletedAt), sql`(${regionBoundaries.areaId}, ${regionBoundaries.regionKey}) in (${sql.join(keys.map(([area, key]) => sql`(${area}::uuid, ${key})`), sql`, `)})`));
    }
    for (let start = 0; start < inserts.length; start += 100) await tx.insert(regionBoundaries).values(inserts.slice(start, start + 100));
    await writeAudit(tx, { correlationId: requestId, actorId, action: 'regionmap.carried', entityType: 'region_boundary', entityId: null, after: summary });
  });
  return summary;
}

export async function summary(db: Database) {
  const regions = await listRegions(db);
  const rows = await db.select({ status: regionBoundaries.status, total: count() }).from(regionBoundaries).where(isNull(regionBoundaries.deletedAt)).groupBy(regionBoundaries.status);
  const by = (status: string) => rows.find((row) => row.status === status)?.total ?? 0;
  const mapped = by('ACTIVE'); const pending = by('PENDING'); const rejected = by('REJECTED');
  return { regions: regions.length, mapped, pending, rejected, not_found: Math.max(0, regions.length - mapped - pending), job };
}

export type RegionListStatus = 'pending' | 'not_found' | 'active';
export async function listBoundaries(db: Database, status: RegionListStatus, search: string, limit: number, offset: number) {
  const term = search.trim() ? '%' + search.trim().replace(/[%_\\]/g, (c) => '\\' + c) + '%' : null;
  if (status === 'not_found') {
    const filter = sql`s.status = 'ACTIVE' and s.deleted_at is null
      and not exists (select 1 from region_boundaries b where b.area_id = s.area_id and b.region_key = s.region_key and b.deleted_at is null and b.status in ('ACTIVE', 'PENDING'))
      ${term ? sql`and s.region_name ilike ${term}` : sql``}`;
    const rows = (await db.execute(sql`select s.area_id, s.region_key, min(s.region_name) as name, bool_or(s.tariff_type = 'LAMKOT') as lamkot from setup_charges s where ${filter}
      group by s.area_id, s.region_key order by bool_or(s.tariff_type = 'LAMKOT') desc, min(s.region_name) limit ${limit} offset ${offset}`)) as unknown as { area_id: string; region_key: string; name: string }[];
    const [totalRow] = (await db.execute(sql`select count(*)::int as total from (select 1 from setup_charges s where ${filter} group by s.area_id, s.region_key) x`)) as unknown as { total: number }[];
    return { total: totalRow?.total ?? 0, items: rows.map((row) => ({ id: null, area_id: row.area_id, region_key: row.region_key, region_name: row.name, status: 'NOT_FOUND', confidence: 0, source_name: null, note: null, match_type: null, source: null, bbox: null })) };
  }
  const where = and(isNull(regionBoundaries.deletedAt), eq(regionBoundaries.status, status === 'pending' ? 'PENDING' : 'ACTIVE'), term ? sql`${regionBoundaries.regionName} ilike ${term}` : undefined);
  const [totalRow] = await db.select({ total: count() }).from(regionBoundaries).where(where);
  const rows = await db.select().from(regionBoundaries).where(where).orderBy(asc(regionBoundaries.confidence), asc(regionBoundaries.regionName)).limit(limit).offset(offset);
  return { total: totalRow?.total ?? 0, items: rows.map((row) => ({ id: row.id, area_id: row.areaId, region_key: row.regionKey, region_name: row.regionName, status: row.status, confidence: row.confidence, source_name: row.sourceName, note: row.note, match_type: row.matchType, source: row.source, bbox: [row.minLng, row.minLat, row.maxLng, row.maxLat] })) };
}

/** Boundaries inside a viewport, for the map (ACTIVE and PENDING). */
export async function boundariesInBox(db: Database, box: { minLng: number; minLat: number; maxLng: number; maxLat: number }, limit = 600) {
  const rows = await db.select().from(regionBoundaries).where(and(isNull(regionBoundaries.deletedAt), inArray(regionBoundaries.status, ['ACTIVE', 'PENDING']), lte(regionBoundaries.minLng, box.maxLng), gte(regionBoundaries.maxLng, box.minLng), lte(regionBoundaries.minLat, box.maxLat), gte(regionBoundaries.maxLat, box.minLat))).limit(limit);
  return { type: 'FeatureCollection' as const, features: rows.map((row) => ({ type: 'Feature' as const, id: row.id, properties: { id: row.id, name: row.regionName, status: row.status, confidence: row.confidence }, geometry: row.geometry })) };
}

/** Which region contains a GPS point: the ACTIVE boundary that contains it. Two boundaries that overlap are reported, never guessed. */
export async function locate(db: Database, lat: number, lng: number) {
  const rows = await db.select().from(regionBoundaries).where(and(isNull(regionBoundaries.deletedAt), eq(regionBoundaries.status, 'ACTIVE'), lte(regionBoundaries.minLng, lng), gte(regionBoundaries.maxLng, lng), lte(regionBoundaries.minLat, lat), gte(regionBoundaries.maxLat, lat)));
  const inside = rows.filter((row) => containsPoint(row.geometry, lng, lat));
  const regions = inside.map((row) => ({ area_id: row.areaId, region_key: row.regionKey, region_name: row.regionName, confidence: row.confidence, source: row.source }));
  return { match: inside.length === 0 ? 'NONE' as const : inside.length === 1 ? 'INSIDE' as const : 'OVERLAP' as const, regions };
}

async function review(db: Database, actorId: string, id: string, action: 'accept' | 'reject', requestId: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(regionBoundaries).where(and(eq(regionBoundaries.id, id), isNull(regionBoundaries.deletedAt))).for('update');
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Batas region tidak ditemukan.');
    if (row.status !== 'PENDING') throw new AppError(409, 'NOT_PENDING', 'Batas ini sudah diputuskan.');
    const status = action === 'accept' ? 'ACTIVE' : 'REJECTED';
    await tx.update(regionBoundaries).set({ status, reviewedBy: actorId, reviewedAt: new Date(), updatedAt: new Date() }).where(eq(regionBoundaries.id, id));
    await writeAudit(tx, { correlationId: requestId, actorId, action: 'regionmap.' + action + 'ed', entityType: 'region_boundary', entityId: id, before: { status: row.status }, after: { status, region: row.regionName, source_name: row.sourceName } });
    return { id, status };
  });
}
export const acceptBoundary = (db: Database, actorId: string, id: string, requestId: string) => review(db, actorId, id, 'accept', requestId);
export const rejectBoundary = (db: Database, actorId: string, id: string, requestId: string) => review(db, actorId, id, 'reject', requestId);

/** Accepts every PENDING match at or above the confidence (default 85). */
export async function acceptAll(db: Database, actorId: string, minConfidence: number, requestId: string) {
  return db.transaction(async (tx) => {
    const rows = await tx.select({ id: regionBoundaries.id }).from(regionBoundaries).where(and(isNull(regionBoundaries.deletedAt), eq(regionBoundaries.status, 'PENDING'), gte(regionBoundaries.confidence, minConfidence))).for('update');
    if (rows.length > 0) {
      for (let start = 0; start < rows.length; start += 500) await tx.update(regionBoundaries).set({ status: 'ACTIVE', reviewedBy: actorId, reviewedAt: new Date(), updatedAt: new Date() }).where(inArray(regionBoundaries.id, rows.slice(start, start + 500).map((row) => row.id)));
    }
    await writeAudit(tx, { correlationId: requestId, actorId, action: 'regionmap.accepted_all', entityType: 'region_boundary', entityId: null, after: { count: rows.length, min_confidence: minConfidence } });
    return { accepted: rows.length };
  });
}

/** The Owner draws a boundary for a region the import did not find (or replaces a wrong one). */
export async function saveManual(db: Database, actorId: string, input: { area_id: string; region_key: string; geometry: unknown }, requestId: string) {
  if (!isGeometry(input.geometry)) throw new AppError(422, 'INVALID_GEOMETRY', 'Bentuk batas tidak valid. Minimal 3 titik yang menutup.');
  const geometry = simplifyGeometry(input.geometry, 0.00001);
  const area = Math.max(...polygonsOf(geometry).map((polygon) => ringArea(polygon[0]!)));
  if (area < 1e-9) throw new AppError(422, 'INVALID_GEOMETRY', 'Batas terlalu kecil.');
  const [region] = await db.select({ name: sql<string>`min(${setupCharges.regionName})` }).from(setupCharges)
    .where(and(eq(setupCharges.areaId, input.area_id), eq(setupCharges.regionKey, input.region_key), eq(setupCharges.status, 'ACTIVE'), isNull(setupCharges.deletedAt)));
  if (!region?.name) throw new AppError(404, 'NOT_FOUND', 'Region tidak ditemukan di Master Ongkir.');
  const values = { areaId: input.area_id, regionKey: input.region_key, regionName: region.name, geometry, ...box(geometry), status: 'ACTIVE', source: 'MANUAL', matchType: 'MANUAL', confidence: 100, sourceName: null, sourceRef: null, note: 'Digambar Owner.', reviewedBy: actorId, reviewedAt: new Date(), updatedAt: new Date() };
  await db.transaction(async (tx) => {
    const [current] = await tx.select({ id: regionBoundaries.id }).from(regionBoundaries).where(and(eq(regionBoundaries.areaId, input.area_id), eq(regionBoundaries.regionKey, input.region_key), isNull(regionBoundaries.deletedAt))).for('update');
    if (current) await tx.update(regionBoundaries).set(values).where(eq(regionBoundaries.id, current.id));
    else await tx.insert(regionBoundaries).values(values);
    await writeAudit(tx, { correlationId: requestId, actorId, action: 'regionmap.drawn', entityType: 'region_boundary', entityId: current?.id ?? null, after: { region: region.name, replaced: Boolean(current) } });
  });
  return { region_name: region.name };
}

/** Removes a boundary (back to "belum dipetakan"). */
export async function removeBoundary(db: Database, actorId: string, id: string, requestId: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(regionBoundaries).where(and(eq(regionBoundaries.id, id), isNull(regionBoundaries.deletedAt))).for('update');
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Batas region tidak ditemukan.');
    await tx.update(regionBoundaries).set({ deletedAt: new Date() }).where(eq(regionBoundaries.id, id));
    await writeAudit(tx, { correlationId: requestId, actorId, action: 'regionmap.removed', entityType: 'region_boundary', entityId: id, before: { region: row.regionName, status: row.status } });
  });
  return { id };
}
