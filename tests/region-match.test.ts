import { describe, expect, it } from 'vitest';
import { assembleRings, containsPoint, isGeometry, overlapArea, pointInside, relationGeometry, simplifyGeometry, subtractGeometry, type Geometry } from '../src/modules/regionmap/geo.js';
import { compact, featuresFromGeoJson, fold, jaroWinkler, kabupatenGroups, kabupatenNames, matchRegions, parseRegionName, regionsForKecamatan, type SourceFeature } from '../src/modules/regionmap/match.js';
import { featuresFromOverpass, fetchOverpass, overpassQuery, villagesOfKecamatan, villagesQuery } from '../src/modules/regionmap/overpass.js';

const square = (x: number, y: number, size = 0.01): Geometry => ({ type: 'Polygon', coordinates: [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]] });
const feature = (name: string, kecamatan: string | null, kabupaten: string | null, x = 112): SourceFeature => ({ id: name + x, name, kecamatan, kabupaten, geometry: square(x, -7) });
const region = (name: string) => ({ key: fold(name), name });

describe('nama region', () => {
  it('melipat awalan, huruf besar, tanda baca, dan ejaan lama', () => {
    expect(fold('Desa Banjar Mendalan')).toBe('banjar mendalan');
    expect(fold('Kel. Tumenggungan')).toBe('tumenggungan');
    expect(compact('Banjar Mendalan')).toBe(compact('Banjarmendalan'));
    expect(compact('Sidodjati')).toBe(compact('Sidojati'));
    expect(parseRegionName('Made, Lamongan, Lamongan - Lamkot')).toEqual({ desa: 'Made', kecamatan: 'Lamongan', kabupaten: 'Lamongan' });
    expect(parseRegionName('Made')).toEqual({ desa: 'Made', kecamatan: null, kabupaten: null });
    expect(jaroWinkler('sukorame', 'sukorame')).toBe(1);
    expect(jaroWinkler('sukorame', 'sukoreme')).toBeGreaterThan(0.9);
    expect(jaroWinkler('made', 'tumenggungan')).toBeLessThan(0.6);
  });
  it('membaca nama kabupaten dari nama region', () => {
    expect(kabupatenNames([region('A, B, Lamongan'), region('C, D, Lamongan'), region('E, F, Gresik')])).toEqual(['Lamongan', 'Gresik']);
    // A typo of a bigger kabupaten joins it instead of becoming another kabupaten to import.
    const grouped = kabupatenGroups([region('A, B, Lamongan'), region('C, D, Lamongan'), region('E, F, Lamogan'), region('G, H, Kab. Gresik'), region('Tanpa Koma')]);
    expect(grouped.groups.map((group) => [group.label, group.count])).toEqual([['Lamongan', 3], ['Gresik', 1]]);
    expect(grouped.missing).toBe(1);
  });
});

describe('pencocokan region ke batas desa', () => {
  const data = [
    feature('Banjarmendalan', 'Lamongan', 'Lamongan'), feature('Tumenggungan', 'Lamongan', 'Lamongan'), feature('Sukorame', 'Lamongan', 'Lamongan'),
    feature('Sidorejo', 'Lamongan', 'Lamongan'), feature('Sidorejo', 'Sugio', 'Lamongan'), feature('Sukomalo', 'Kedungpring', 'Lamongan'),
    feature('Made', 'Lamongan', 'Gresik'),
  ];
  const run = (name: string) => matchRegions([region(name)], data)[0]!;

  it('nama persis dan kecamatan sama diterima otomatis', () => {
    const r = run('Tumenggungan, Lamongan, Lamongan');
    expect(r.kind).toBe('EXACT'); expect(r.confidence).toBe(100); expect(r.feature?.name).toBe('Tumenggungan');
  });
  it('spasi dan awalan Desa tidak menghalangi', () => {
    expect(run('Desa Banjar Mendalan, Kec. Lamongan, Kab. Lamongan').kind).toBe('EXACT');
  });
  it('ejaan hampir sama dengan kecamatan sama diterima otomatis', () => {
    const r = run('Sukoreme, Lamongan, Lamongan');
    expect(r.kind).toBe('AUTO_FUZZY'); expect(r.feature?.name).toBe('Sukorame');
  });
  it('nama sama di dua kecamatan dipilih lewat kecamatan', () => {
    expect(run('Sidorejo, Sugio, Lamongan').feature?.kecamatan).toBe('Sugio');
    expect(run('Sidorejo, Lamongan, Lamongan').feature?.kecamatan).toBe('Lamongan');
  });
  it('nama sama di dua kecamatan tanpa kecamatan diminta ditinjau Owner', () => {
    const r = run('Sidorejo');
    expect(r.kind).toBe('PENDING'); expect(r.reason).toContain('2 kecamatan');
  });
  it('desa yang sama di kabupaten lain tidak dicocokkan', () => {
    expect(run('Made, Lamongan, Lamongan').kind).not.toBe('EXACT');
  });
  it('kecamatan berbeda untuk nama yang sama menunggu tinjauan', () => {
    const r = run('Sukomalo, Lamongan, Lamongan');
    expect(r.kind).toBe('PENDING'); expect(r.confidence).toBe(60); expect(r.feature?.kecamatan).toBe('Kedungpring');
  });
  it('tidak ada kandidat berarti tidak ketemu', () => {
    expect(run('Karanggeneng, Karanggeneng, Lamongan').kind).toBe('NONE');
  });
  it('ejaan mirip dengan kecamatan berbeda tidak dipaksakan', () => {
    expect(run('Sukorame, Kedungpring, Lamongan').kind).not.toBe('AUTO_FUZZY');
    expect(run('Sukomalo, Kedungpring, Lamongan').kind).toBe('EXACT');
  });
});

describe('geometri', () => {
  it('cuts a drawn shape out of a region: a hole inside, a bite at the edge, nothing left when covered (Cak Ed, 30 Nov 2026)', () => {
    const sq = (x: number, y: number, size: number): Geometry => ({ type: 'Polygon', coordinates: [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]] });
    const hole = subtractGeometry(sq(0, 0, 4), [sq(1, 1, 1)])!;
    expect(containsPoint(hole, 1.5, 1.5)).toBe(false);
    expect(containsPoint(hole, 3, 3)).toBe(true);
    const bite = subtractGeometry(sq(0, 0, 4), [sq(3, 3, 2)])!;
    expect(containsPoint(bite, 3.5, 3.5)).toBe(false);
    expect(containsPoint(bite, 1, 1)).toBe(true);
    expect(overlapArea(bite, sq(3, 3, 2))).toBeLessThan(1e-9);
    expect(subtractGeometry(sq(1, 1, 1), [sq(0, 0, 4)])).toBeNull();
    expect(subtractGeometry(sq(0, 0, 1), [sq(5, 5, 1)])).toEqual(sq(0, 0, 1));
    expect(overlapArea(sq(0, 0, 2), sq(1, 1, 2))).toBeCloseTo(1, 6);
    expect(overlapArea(sq(0, 0, 1), sq(1, 0, 1))).toBeCloseTo(0, 9);
  });

  it('titik di dalam, di luar, dan di lubang', () => {
    const holed: Geometry = { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]] };
    expect(containsPoint(holed, 2, 2)).toBe(true);
    expect(containsPoint(holed, 5, 5)).toBe(false);
    expect(containsPoint(holed, 11, 5)).toBe(false);
  });
  it('titik dalam bentuk cekung selalu berada di dalam', () => {
    const concave: Geometry = { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [6, 10], [6, 2], [4, 2], [4, 10], [0, 10], [0, 0]]] };
    const [lng, lat] = pointInside(concave);
    expect(containsPoint(concave, lng, lat)).toBe(true);
  });
  it('menolak geometri rusak', () => {
    expect(isGeometry({ type: 'Polygon', coordinates: [[[0, 0], [1, 1]]] })).toBe(false);
    expect(isGeometry({ type: 'Point', coordinates: [0, 0] })).toBe(false);
    expect(isGeometry(square(112, -7))).toBe(true);
  });
  it('menyederhanakan tanpa merusak bentuk', () => {
    const wavy: Geometry = { type: 'Polygon', coordinates: [[[0, 0], [0.5, 0.000001], [1, 0], [1, 1], [0.5, 1.000001], [0, 1], [0, 0]]] };
    const simple = simplifyGeometry(wavy);
    expect((simple as { coordinates: number[][][] }).coordinates[0]!.length).toBe(5);
    expect(containsPoint(simple, 0.5, 0.5)).toBe(true);
  });
  it('menyambung way acak menjadi cincin tertutup', () => {
    const rings = assembleRings([[[0, 0], [1, 0]], [[1, 1], [1, 0]], [[1, 1], [0, 1]], [[0, 0], [0, 1]]]);
    expect(rings).toHaveLength(1); expect(rings[0]!.length).toBe(5);
  });
});

describe('data OpenStreetMap', () => {
  const way = (points: [number, number][], role = 'outer') => ({ type: 'way', role, geometry: points.map(([lon, lat]) => ({ lon, lat })) });
  const boundary = (id: number, name: string, level: string, x: number, size: number) => ({
    type: 'relation', id, tags: { name, admin_level: level, boundary: 'administrative' },
    members: [way([[x, 0], [x + size, 0], [x + size, size]]), way([[x, 0], [x, size], [x + size, size]])],
  });
  it('membentuk desa dan menentukan kecamatannya dari poligon kecamatan', () => {
    const found = featuresFromOverpass([boundary(1, 'Lamongan', '6', 0, 10), boundary(2, 'Sugio', '6', 20, 10), boundary(3, 'Sukorame', '7', 2, 2), boundary(4, 'Sidorejo', '7', 22, 2), { type: 'node', id: 9 }], 'Lamongan');
    expect(found.kecamatan).toBe(2);
    expect(found.features.map((item) => [item.name, item.kecamatan])).toEqual([['Sukorame', 'Lamongan'], ['Sidorejo', 'Sugio']]);
    expect(found.features[0]!.kabupaten).toBe('Lamongan');
  });
  it('desa tetangga di perbatasan tidak ikut kecamatan ini; tanpa bentuk kecamatan semua desa dianggap di dalam', () => {
    const found = villagesOfKecamatan([boundary(1, 'Kecamatan Sugio', '6', 0, 10), boundary(3, 'Kedungbanjar', '7', 2, 2), boundary(4, 'Tetangga', '7', 22, 2)], 'Lamongan', 'Sugio');
    expect(found.features.map((item) => [item.name, item.kecamatan])).toEqual([['Kedungbanjar', 'Sugio']]);
    expect(found.skipped).toBe(1);
    expect(villagesOfKecamatan([boundary(3, 'Kedungbanjar', '7', 2, 2)], 'Lamongan', 'Sugio').features[0]!.kecamatan).toBe('Sugio');
  });
  it('relasi yang tidak menutup dilewati', () => {
    expect(relationGeometry({ type: 'relation', id: 1, members: [way([[0, 0], [1, 0], [1, 1]])] })).toBeNull();
  });
  it('permintaan Overpass tidak menerima karakter berbahaya', () => {
    expect(overpassQuery('Lamongan')).toContain('Lamongan');
    expect(overpassQuery('La"mongan;out')).not.toContain('"mongan');
    expect(() => overpassQuery('..')).toThrow();
  });
  it('mencari kabupaten dengan nama persis (cepat), bukan regex atas semua area', () => {
    const query = overpassQuery('Lamongan');
    expect(query).toContain('["name"="Kabupaten Lamongan"]');
    expect(query).not.toContain('~');
    expect(query).toContain('out tags;');
    expect(villagesQuery(123)).toContain('rel(123)->.r;.r map_to_area');
    expect(() => villagesQuery(-1)).toThrow();
  });
});

describe('berkas GeoJSON', () => {
  it('membaca nama properti BIG, GADM, dan OSM', () => {
    const geometry = square(112, -7);
    const { features, skipped } = featuresFromGeoJson({ features: [
      { type: 'Feature', properties: { WADMKD: 'Made', WADMKC: 'Lamongan', WADMKK: 'Lamongan' }, geometry },
      { type: 'Feature', properties: { NAME_4: 'Sukorame', NAME_3: 'Lamongan', NAME_2: 'Lamongan' }, geometry },
      { type: 'Feature', properties: { name: 'Kecamatan Lamongan', admin_level: '6' }, geometry },
      { type: 'Feature', properties: { name: 'Tanpa Bentuk' }, geometry: null },
    ] }, isGeometry);
    expect(features.map((item) => item.name)).toEqual(['Made', 'Sukorame']);
    expect(features[0]!.kecamatan).toBe('Lamongan'); expect(skipped).toBe(2);
  });
});

describe('pengambilan dari server data peta', () => {
  const ok = (text: string) => async () => ({ ok: true, status: 200, text: async () => text });
  const fast = { wait: async () => {} };
  it('menyebut alasan yang jelas saat jaringan gagal, bukan pesan umum', async () => {
    const down = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
    await expect(fetchOverpass('q', down, ['https://a.example/api'], fast)).rejects.toThrow('a.example: ENOTFOUND');
  });
  it('mengenali jawaban yang bukan JSON dan catatan galat server', async () => {
    await expect(fetchOverpass('q', ok('<html>Too many requests</html>'), ['https://a.example/api'], fast)).rejects.toThrow('bukan JSON');
    await expect(fetchOverpass('q', ok(JSON.stringify({ elements: [], remark: 'runtime error: Query timed out' })), ['https://a.example/api'], fast)).rejects.toThrow('Query timed out');
    // Lamongan, 23 Nov 2026: a server that ran out of time sent 3 of 27 kecamatan with a remark; that is a failure, not the list.
    await expect(fetchOverpass('q', ok(JSON.stringify({ elements: [{ type: 'relation', id: 1 }], remark: 'runtime error: Query run out of memory using about 2048 MB of RAM.' })), ['https://a.example/api'], fast)).rejects.toThrow('out of memory');
  });
  it('mencoba server cadangan dan memakai jawaban yang berhasil', async () => {
    let calls = 0;
    const flaky = async () => { calls++; return calls === 1 ? { ok: false, status: 429, text: async () => '' } : { ok: true, status: 200, text: async () => JSON.stringify({ elements: [{ type: 'relation', id: 1 }] }) }; };
    expect(await fetchOverpass('q', flaky, ['https://a.example/x', 'https://b.example/y'])).toHaveLength(1);
  });
  it('menunggu lalu mengulang saat semua server sibuk (502/504)', async () => {
    let calls = 0; const waits: number[] = [];
    const busy = async () => { calls++; return calls <= 2 ? { ok: false, status: calls === 1 ? 502 : 504, text: async () => '' } : { ok: true, status: 200, text: async () => JSON.stringify({ elements: [{ type: 'relation', id: 7 }] }) }; };
    expect(await fetchOverpass('q', busy, ['https://a.example/x', 'https://b.example/y'], { wait: async (ms) => { waits.push(ms); } })).toHaveLength(1);
    expect(waits).toEqual([15_000]);
    const down = async () => ({ ok: false, status: 504, text: async () => '' });
    await expect(fetchOverpass('q', down, ['https://a.example/x'], { rounds: 2, wait: async () => {} })).rejects.toThrow('menolak permintaan (504)');
  });

  it('matches a region only against its own kecamatan during the step-by-step import', () => {
    const regions = [{ key: 'a', name: 'Kedungbanjar, Sugio, Lamongan' }, { key: 'b', name: 'Kedungbanjar, Sambeng, Lamongan' }, { key: 'c', name: 'Sidokumpul, Laren Baru, Lamongan' }, { key: 'd', name: 'Sendangrejo' }];
    const kecamatan = ['Sambeng', 'Sugio', 'Lamongan', 'Paciran'];
    expect(regionsForKecamatan(regions, 'Sambeng', kecamatan).map((region) => region.key)).toEqual(['b', 'c', 'd']);
    expect(regionsForKecamatan(regions, 'Kecamatan Sugio', kecamatan).map((region) => region.key)).toEqual(['a', 'c', 'd']);
  });
});
