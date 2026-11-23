import type { Geometry } from './geo.js';

/**
 * Matches the Master Ongkir regions ("Desa, Kecamatan, Kabupaten") to boundary features of an open dataset by name (Cak Ed, 22 Nov 2026,
 * poin 26: the Owner must not map thousands of regions by hand). Layers, strictest first:
 *   EXACT      same desa name (spelling variants folded) and no kecamatan or kabupaten conflict, one candidate: accepted without review.
 *   AUTO_FUZZY close spelling (Jaro-Winkler >= 0.92), same kecamatan, a clear winner: accepted without review.
 *   PENDING    anything plausible but not certain: the Owner confirms it (one tap, or "Terima semua").
 *   NONE       no usable candidate: the Owner draws it, or it stays unmapped.
 */
export type RegionRef = { key: string; name: string };
export type SourceFeature = { id: string; name: string; kecamatan: string | null; kabupaten: string | null; geometry: Geometry };
export type MatchKind = 'EXACT' | 'AUTO_FUZZY' | 'PENDING' | 'NONE';
export type MatchResult = { region: RegionRef; kind: MatchKind; feature: SourceFeature | null; confidence: number; reason: string };
export type ParsedRegion = { desa: string; kecamatan: string | null; kabupaten: string | null };

const PREFIX = /^(?:(?:desa|kelurahan|kel|kec|kecamatan|kab|kabupaten|kota|ds)\b\s*)+/;

/** Lower case, no accents or punctuation, no administrative prefix (Desa, Kelurahan, Kec., Kabupaten ...). */
export function fold(value: string): string {
  const base = value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  return base.replace(PREFIX, '').replace(/\s+/g, ' ').trim();
}

/** Folded name without spaces and with the old spelling (dj, tj, oe) brought to the current one: "Banjar Mendalan" equals "Banjarmendalan". */
export function compact(value: string): string {
  return fold(value).replace(/\s+/g, '').replace(/dj/g, 'j').replace(/tj/g, 'c').replace(/oe/g, 'u').replace(/([a-z])\1+/g, '$1');
}

export function parseRegionName(name: string): ParsedRegion {
  const clean = name.replace(/\s*-\s*(?:no\s+)?lamkot\s*$/i, '').replace(/\s*\((?:no\s+)?lamkot\)\s*$/i, '');
  const parts = clean.split(',').map((part) => part.trim()).filter(Boolean);
  return { desa: parts[0] ?? clean.trim(), kecamatan: parts[1] ?? null, kabupaten: parts[2] ?? null };
}

export function jaroWinkler(left: string, right: string): number {
  if (left === right) return 1;
  if (!left || !right) return 0;
  const range = Math.max(0, Math.floor(Math.max(left.length, right.length) / 2) - 1);
  const leftHit = new Array<boolean>(left.length).fill(false); const rightHit = new Array<boolean>(right.length).fill(false);
  let matches = 0;
  for (let i = 0; i < left.length; i++) {
    for (let j = Math.max(0, i - range); j < Math.min(right.length, i + range + 1); j++) {
      if (!rightHit[j] && left[i] === right[j]) { leftHit[i] = true; rightHit[j] = true; matches++; break; }
    }
  }
  if (matches === 0) return 0;
  let transpositions = 0; let k = 0;
  for (let i = 0; i < left.length; i++) {
    if (!leftHit[i]) continue;
    while (!rightHit[k]) k++;
    if (left[i] !== right[k]) transpositions++;
    k++;
  }
  const jaro = (matches / left.length + matches / right.length + (matches - transpositions / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && left[prefix] === right[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/** Same administrative name, allowing small spelling differences ("Sugio" and "Kec. Sugio", "Glagah" and "Glagahh"). */
export function sameName(left: string | null | undefined, right: string | null | undefined): boolean {
  if (!left || !right) return false;
  const a = compact(left); const b = compact(right);
  return Boolean(a && b) && (a === b || jaroWinkler(a, b) >= 0.88);
}

/**
 * The regions to match against the villages of one kecamatan during the step-by-step import. A region that names another kecamatan of
 * the same kabupaten waits for its own kecamatan, so "Kedungbanjar, Sugio" is never tied to the Kedungbanjar of Sambeng just because
 * Sambeng was fetched first. A region whose kecamatan is unknown or not a kecamatan of the kabupaten (a typo) is matched everywhere.
 */
export function regionsForKecamatan<T extends RegionRef>(regions: readonly T[], kecamatan: string, kecamatanOfKabupaten: readonly string[]): T[] {
  return regions.filter((region) => {
    const own = parseRegionName(region.name).kecamatan;
    if (!own || sameName(own, kecamatan)) return true;
    return !kecamatanOfKabupaten.some((name) => sameName(name, own));
  });
}

type Relation = 'equal' | 'close' | 'unknown' | 'differs';
function relate(left: string | null, right: string | null): Relation {
  if (!left || !right) return 'unknown';
  const a = compact(left); const b = compact(right);
  if (!a || !b) return 'unknown';
  if (a === b) return 'equal';
  return jaroWinkler(a, b) >= 0.88 ? 'close' : 'differs';
}

type Prepared = { feature: SourceFeature; desa: string };

export function matchRegions(regions: readonly RegionRef[], features: readonly SourceFeature[]): MatchResult[] {
  const prepared: Prepared[] = features.map((feature) => ({ feature, desa: compact(feature.name) })).filter((item) => item.desa);
  const byKecamatan = new Map<string, Prepared[]>();
  for (const item of prepared) {
    const key = item.feature.kecamatan ? compact(item.feature.kecamatan) : '';
    byKecamatan.set(key, [...(byKecamatan.get(key) ?? []), item]);
  }
  const kecamatanNames = [...byKecamatan.keys()].filter(Boolean);

  return regions.map((region): MatchResult => {
    const parsed = parseRegionName(region.name);
    const desa = compact(parsed.desa);
    const none = (reason: string): MatchResult => ({ region, kind: 'NONE', feature: null, confidence: 0, reason });
    if (!desa) return none('Nama desa kosong.');

    // Candidates: the matching kecamatan group(s) when the region names one, otherwise every feature.
    let pool: Prepared[] = prepared;
    if (parsed.kecamatan) {
      const wanted = compact(parsed.kecamatan);
      const groups = kecamatanNames.filter((name) => name === wanted || jaroWinkler(name, wanted) >= 0.88);
      pool = groups.flatMap((name) => byKecamatan.get(name) ?? []);
      if (pool.length === 0) pool = prepared; // the kecamatan is spelled differently in the dataset: judge by desa and kabupaten alone
    }
    const poolSet = new Set(pool);
    const scored = pool.map((item) => {
      const kecamatan = relate(parsed.kecamatan, item.feature.kecamatan);
      const kabupaten = relate(parsed.kabupaten, item.feature.kabupaten);
      const similarity = item.desa === desa ? 1 : Math.min(0.99, jaroWinkler(desa, item.desa));
      const rank = similarity * 100 - (kecamatan === 'differs' ? 40 : 0) - (kabupaten === 'differs' ? 40 : 0) + (kecamatan === 'equal' ? 3 : 0) + (kabupaten === 'equal' ? 1 : 0);
      return { item, kecamatan, kabupaten, similarity, rank };
    }).filter((row) => row.similarity >= 0.8).sort((a, b) => b.rank - a.rank);
    const best = scored[0];
    const elsewhere = prepared.filter((item) => item.desa === desa && !poolSet.has(item) && relate(parsed.kabupaten, item.feature.kabupaten) !== 'differs');
    if (!best || best.kabupaten === 'differs') {
      if (elsewhere.length > 0) return { region, kind: 'PENDING', feature: elsewhere[0]!.feature, confidence: elsewhere.length === 1 ? 60 : 50, reason: 'Nama desa sama tetapi ada di kecamatan "' + (elsewhere[0]!.feature.kecamatan ?? '?') + '", bukan "' + (parsed.kecamatan ?? '?') + '".' };
      return none(best ? 'Nama serupa hanya ada di kabupaten lain.' : 'Tidak ada desa dengan nama serupa di data publik.');
    }

    const second = scored[1];
    const sameName = scored.filter((row) => row.similarity === 1 && row.kecamatan !== 'differs' && row.kabupaten !== 'differs');
    if (best.similarity === 1 && best.kecamatan !== 'differs') {
      if (sameName.length === 1) {
        const certain = best.kecamatan === 'equal' || (best.kecamatan === 'unknown' && !parsed.kecamatan);
        return { region, kind: 'EXACT', feature: best.item.feature, confidence: certain ? 100 : best.kecamatan === 'close' ? 98 : 96, reason: certain ? 'Nama desa dan kecamatan sama.' : 'Nama desa sama, kecamatan hampir sama.' };
      }
      return { region, kind: 'PENDING', feature: best.item.feature, confidence: 70, reason: 'Nama desa ini ada di ' + sameName.length + ' kecamatan, pastikan yang benar.' };
    }
    if (best.similarity >= 0.92 && best.kecamatan === 'equal' && (!second || best.similarity - second.similarity >= 0.04 || second.kecamatan === 'differs')) {
      return { region, kind: 'AUTO_FUZZY', feature: best.item.feature, confidence: Math.round(best.similarity * 100), reason: 'Ejaan hampir sama ("' + best.item.feature.name + '"), kecamatan sama.' };
    }
    if (elsewhere.length > 0) return { region, kind: 'PENDING', feature: elsewhere[0]!.feature, confidence: elsewhere.length === 1 ? 60 : 50, reason: 'Nama desa sama tetapi ada di kecamatan "' + (elsewhere[0]!.feature.kecamatan ?? '?') + '", bukan "' + (parsed.kecamatan ?? '?') + '".' };
    if (best.similarity === 1) return { region, kind: 'PENDING', feature: best.item.feature, confidence: 60, reason: 'Nama desa sama tetapi kecamatan berbeda ("' + (best.item.feature.kecamatan ?? '?') + '").' };
    // A merely similar name is a guess (Sukomalo is not Sukorame): it always waits for the Owner and never passes "Terima semua" (85).
    if (best.similarity >= 0.85 && best.kecamatan !== 'differs') {
      return { region, kind: 'PENDING', feature: best.item.feature, confidence: Math.max(40, Math.round(best.similarity * 100) - 10 - (best.kecamatan === 'unknown' ? 5 : 0)), reason: 'Ejaan mirip dengan "' + best.item.feature.name + '", pastikan desanya sama.' };
    }
    return none('Tidak ada kandidat yang cukup mirip.');
  });
}

export type KabupatenGroup = { label: string; count: number; keys: string[] };

/**
 * The kabupaten a region list covers (third part of "Desa, Kecamatan, Kabupaten"), most used first. A spelling that differs only a
 * little from a bigger one ("Lamogan" next to "Lamongan") is a typo of it, not another kabupaten, so it joins that group.
 */
export function kabupatenGroups(regions: readonly RegionRef[]): { groups: KabupatenGroup[]; missing: number } {
  const counts = new Map<string, number>();
  let missing = 0;
  for (const region of regions) {
    const key = fold(parseRegionName(region.name).kabupaten ?? '');
    if (!key) { missing++; continue; }
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const groups: KabupatenGroup[] = [];
  for (const [key, count] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    const home = groups.find((group) => jaroWinkler(compact(group.keys[0]!), compact(key)) >= 0.9);
    if (home) { home.count += count; home.keys.push(key); continue; }
    groups.push({ label: key.replace(/\b\w/g, (letter) => letter.toUpperCase()), count, keys: [key] });
  }
  return { groups, missing };
}

export function kabupatenNames(regions: readonly RegionRef[]): string[] {
  return kabupatenGroups(regions).groups.map((group) => group.label);
}

// ---- Feature intake -----------------------------------------------------------------------------

const pick = (props: Record<string, unknown>, keys: readonly string[]): string | null => {
  for (const key of keys) {
    const value = props[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
};

/**
 * Reads a GeoJSON FeatureCollection of village boundaries. Understands the usual property names of OpenStreetMap exports, the BIG / BPS
 * shapefiles (WADMKD, WADMKC, WADMKK) and GADM (NAME_4, NAME_3, NAME_2). Features without a usable name or geometry are skipped.
 */
export function featuresFromGeoJson(collection: unknown, isGeometry: (value: unknown) => value is Geometry): { features: SourceFeature[]; skipped: number } {
  const items = (collection as { features?: unknown[] } | null)?.features;
  if (!Array.isArray(items)) return { features: [], skipped: 0 };
  const features: SourceFeature[] = []; let skipped = 0;
  items.forEach((item, index) => {
    const feature = item as { properties?: Record<string, unknown> | null; geometry?: unknown; id?: unknown };
    const props = feature.properties ?? {};
    const level = pick(props, ['admin_level', 'level']);
    const name = pick(props, ['WADMKD', 'NAME_4', 'desa', 'DESA', 'Desa', 'nama_desa', 'KELDESA', 'village', 'name', 'NAME', 'nama', 'NAMOBJ']);
    if (!name || !isGeometry(feature.geometry) || (level && !['7', '8'].includes(level) && /^\d+$/.test(level))) { skipped++; return; }
    features.push({
      id: String(feature.id ?? props['@id'] ?? props['id'] ?? 'f' + index), name,
      kecamatan: pick(props, ['WADMKC', 'NAME_3', 'kecamatan', 'KECAMATAN', 'Kecamatan', 'district', 'is_in:district', 'addr:district']),
      kabupaten: pick(props, ['WADMKK', 'NAME_2', 'kabupaten', 'KABUPATEN', 'Kabupaten', 'kab_kota', 'regency', 'is_in:regency', 'addr:city']),
      geometry: feature.geometry,
    });
  });
  return { features, skipped };
}
