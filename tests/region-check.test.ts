import { describe, expect, it } from 'vitest';
import { afterPlaceChange, arrivedAtPlace, currentCheck, judgeRegion, mergeCheck, regionFlags, regionPlaceFor, regionPlaces, regionPlacesView, settledHere, withRegionCheck } from '../src/modules/orders/region-check.js';
import { deliveryFeeChangeText, distanceText, regionCheckView, regionEventText, regionPlaceWord, regionQuestionText, regionResultText, type RegionCheck } from '../src/shared/region-check.js';

// Validasi Region (audit 22 Des 2026): aturan murni tanpa database.
const check = (over: Partial<RegionCheck> = {}): RegionCheck => ({ target: 'ASAL', result: 'SESUAI', order_regions: ['Tanjung'], found: ['Tanjung'], at: '2026-12-22T03:00:00.000Z', via: 'PROGRESS', ...over });
const away = (over: Partial<RegionCheck> = {}): RegionCheck => check({ result: 'BERBEDA', found: ['Sidoharjo'], distance_m: 3003, ...over });
const moved = { from: 'Tanjung', to: 'Sidoharjo', delivery_fee_before: 7000, delivery_fee_after: 7000 };

describe('Menilai posisi terhadap region order', () => {
  const judge = (distance: number | null, accuracy: number | null = 10, mapped = true) => judgeRegion({ distance, accuracy, mapped });

  it('di dalam region atau paling jauh 500 m dari batasnya: Sesuai', () => {
    expect(judge(0)).toEqual({ result: 'SESUAI' });
    expect(judge(500)).toEqual({ result: 'SESUAI' });
    expect(judge(501)).toEqual({ result: 'BERBEDA' });
  });
  it('di titik yang belum ada region petanya tetap diukur ke region order', () => {
    expect(judge(220, 10, false)).toEqual({ result: 'SESUAI' });
    expect(judge(60_000, 10, false)).toEqual({ result: 'TIDAK_DI_PETA', reason: 'DI_LUAR_PETA' });
  });
  it('region order yang belum ada di peta tidak bisa dinilai', () => {
    expect(judge(null)).toEqual({ result: 'TIDAK_DI_PETA', reason: 'REGION_BELUM_DI_PETA' });
  });
  it('GPS kasar tidak menuduh dan tidak meluluskan bila masih meragukan', () => {
    expect(judge(700, 300)).toEqual({ result: 'BELUM', reason: 'GPS_KURANG_AKURAT' });
    expect(judge(0, 1400)).toEqual({ result: 'BELUM', reason: 'GPS_KURANG_AKURAT' });
    expect(judge(0, 300)).toEqual({ result: 'SESUAI' });
    expect(judge(10_000, 1400)).toEqual({ result: 'BERBEDA' });
    expect(judge(501, 100)).toEqual({ result: 'BERBEDA' });
    expect(judge(600, null)).toEqual({ result: 'BERBEDA' });
  });
});

describe('Tempat yang divalidasi', () => {
  const order = (status: string, over: { picked?: number; extra?: string[]; recipients?: string[]; code?: string } = {}) => ({
    status, pricingSnapshot: { service: { code: over.code ?? 'ED_FOOD' } },
    pickupSnapshot: { outlet_name: 'KFC', region_name: 'Tanjung', additional: (over.extra ?? []).map((region_name) => ({ outlet_name: 'Outlet ' + region_name, region_name })), ...(over.picked === undefined ? {} : { picked_stops: over.picked }) },
    destinationSnapshot: { region_name: 'Banjarmendalan', additional: (over.recipients ?? []).map((region_name) => ({ region_name })) },
  });
  const key = (value: ReturnType<typeof order>, progress: string | null) => regionPlaceFor(value, progress)?.key ?? null;

  it('Tiba dan Pesanan Diambil memeriksa Asal, Tiba di pelanggan dan Selesai memeriksa Tujuan', () => {
    const plain = order('GOING_TO_PICKUP');
    expect(['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'].map((step) => key(plain, step))).toEqual([null, 'ASAL', 'ASAL', null, 'TUJUAN', 'TUJUAN']);
  });
  it('tombol memeriksa tempat yang sedang dituju', () => {
    expect(key(order('GOING_TO_PICKUP'), null)).toBe('ASAL');
    expect(key(order('ARRIVED_PICKUP'), null)).toBe('ASAL');
    expect(key(order('PICKED_UP', { picked: 1 }), null)).toBe('TUJUAN');
    expect(key(order('GOING_TO_CUSTOMER'), null)).toBe('TUJUAN');
  });
  it('beberapa outlet: tiap outlet punya hasil sendiri, dan setelah outlet pertama diambil yang diperiksa outlet kedua', () => {
    const two = order('PICKED_UP', { picked: 1, extra: ['Sidoharjo'] });
    expect(regionPlaces(two).map((place) => [place.key, place.name, place.regions])).toEqual([['ASAL', 'KFC', ['Tanjung']], ['ASAL_1', 'Outlet Sidoharjo', ['Sidoharjo']], ['TUJUAN', null, ['Banjarmendalan']]]);
    expect(key(two, null)).toBe('ASAL_1');
    expect(key({ ...two, status: 'GOING_TO_PICKUP' }, 'ARRIVED_PICKUP')).toBe('ASAL_1');
    expect(regionPlaceFor(two, null)?.others).toEqual(['Tanjung']);
    expect(key(order('PICKED_UP', { picked: 2, extra: ['Sidoharjo'] }), null)).toBe('TUJUAN');
  });
  it('outlet yang sudah terbukti didatangi tidak membenarkan Tiba di outlet berikutnya dari tempat yang sama', () => {
    const two = order('GOING_TO_PICKUP', { picked: 1, extra: ['Sidoharjo'] });
    const others = (first: RegionCheck) => regionPlaceFor({ ...two, destinationSnapshot: { ...two.destinationSnapshot, region_checks: { ASAL: first } } }, 'ARRIVED_PICKUP')?.others;
    expect(others(check())).toEqual([]);
    // Outlet didatangi terbalik: outlet pertama ditekan di Sidoharjo, jadi Tanjung memang belum didatangi.
    expect(others(check({ found: ['Sidoharjo'], other_region: 'Sidoharjo' }))).toEqual(['Tanjung']);
    // Tombol yang ditekan di jalan bukan bukti sudah datang, dan posisi yang tidak jelas juga bukan.
    expect(others(check({ early: true }))).toEqual(['Tanjung']);
    expect(others(check({ result: 'BELUM', reason: 'TANPA_GPS', found: [] }))).toEqual(['Tanjung']);
    // Driver sudah menjawab di tempatnya bahwa region outlet pertama benar: outlet itu selesai.
    expect(others(away({ chosen: 'Tanjung' }))).toEqual([]);
    expect(others(away())).toEqual(['Tanjung']);
  });
  it('dua outlet di region yang sama: yang satu selesai, yang lain tetap boleh didatangi lebih dulu', () => {
    const three = order('GOING_TO_PICKUP', { picked: 2, extra: ['Tanjung', 'Sidoharjo'] });
    const others = (checks: Record<string, RegionCheck>) => regionPlaceFor({ ...three, destinationSnapshot: { ...three.destinationSnapshot, region_checks: checks } }, 'ARRIVED_PICKUP')?.others;
    // Outlet kedua ditekan di Sidoharjo, jadi satu outlet Tanjung belum didatangi.
    expect(others({ ASAL: check(), ASAL_1: check({ place_index: 1, found: ['Sidoharjo'], other_region: 'Sidoharjo' }) })).toEqual(['Tanjung']);
    expect(others({ ASAL: check(), ASAL_1: check({ place_index: 1 }) })).toEqual([]);
  });
  it('beberapa penerima memakai satu tempat Tujuan dengan semua regionnya', () => {
    expect(regionPlaceFor(order('GOING_TO_CUSTOMER', { recipients: ['Sidoharjo', 'Banjarmendalan'] }), 'COMPLETED')).toMatchObject({ key: 'TUJUAN', regions: ['Banjarmendalan', 'Sidoharjo'] });
  });
  it('Ed-Random hanya punya satu tempat', () => {
    const task = order('PICKED_UP', { code: 'ED_RANDOM', picked: 1 });
    // Its region is the one the ongkir is priced on and the driver reads as Lokasi Bantuan: the destination's, also after Ganti Alamat.
    expect(regionPlaces(task)).toMatchObject([{ key: 'ASAL', name: null, regions: ['Banjarmendalan'], others: [] }]);
    expect(key(task, 'COMPLETED')).toBe('ASAL');
    expect(key(task, null)).toBe('ASAL');
  });
  it('menandai tempat yang belum dituju, sedang dituju, dan sudah lewat', () => {
    expect(regionPlaces(order('PICKED_UP', { picked: 1, extra: ['Sidoharjo'] })).map((place) => place.phase)).toEqual(['LEWAT', 'SEKARANG', 'NANTI']);
    expect(regionPlaces(order('COMPLETED', { picked: 1 })).map((place) => place.phase)).toEqual(['LEWAT', 'LEWAT']);
    expect(regionPlaces(order('GOING_TO_PICKUP')).map((place) => place.phase)).toEqual(['SEKARANG', 'NANTI']);
  });
  it('driver baru dianggap di tempat setelah menekan Tiba', () => {
    expect(['ASSIGNED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER'].map((status) => arrivedAtPlace(order(status)))).toEqual([false, false, true, false, false, true]);
    expect(arrivedAtPlace(order('PICKED_UP', { code: 'ED_RANDOM' }))).toBe(true);
  });
  it('sebelum driver berangkat, dan pada order batal, tempat yang tidak didatangi belum sampai', () => {
    for (const status of ['WAITING_ADMIN', 'ASSIGNED', 'CANCELLED']) expect(regionPlaces(order(status)).map((place) => place.phase)).toEqual(['NANTI', 'NANTI']);
  });
});

describe('Hasil yang tersimpan dibaca terhadap region order sekarang', () => {
  it('region sudah diganti ke region posisi: Sesuai, bukan Berbeda lagi', () => {
    expect(currentCheck(away({ chosen: 'Sidoharjo', repriced: moved }), ['Sidoharjo'])).toMatchObject({ result: 'SESUAI', chosen: 'Sidoharjo', repriced: moved, distance_m: 3003 });
  });
  it('Admin mengganti region ke region posisi driver: Sesuai', () => {
    expect(currentCheck(away(), ['Sidoharjo'])).toMatchObject({ result: 'SESUAI', distance_m: 0 });
    // Sesuai by tolerance from the neighbouring region, then the order moves to that neighbour: the driver stood inside it.
    expect(currentCheck(check({ found: ['Sidoharjo'], distance_m: 205 }), ['Sidoharjo'])).toMatchObject({ result: 'SESUAI', distance_m: 0 });
    expect(currentCheck(check({ found: ['Sidoharjo'], distance_m: 205 }), ['Tanjung'])).toMatchObject({ result: 'SESUAI', distance_m: 205 });
  });
  it('region diganti ke tempat lain: hasil lama tidak berlaku', () => {
    expect(currentCheck(check(), ['Made'])).toBeNull();
    expect(currentCheck(away({ chosen: 'Tanjung' }), ['Made'])).toBeNull();
    expect(currentCheck(undefined, ['Made'])).toBeNull();
  });
  it('region yang dipilih lewat titik peta tetap berlaku', () => {
    expect(currentCheck(away({ chosen: 'Made', repriced: { ...moved, to: 'Made' } }), ['Made'])).toMatchObject({ chosen: 'Made' });
  });
  it('tulisan region yang berbeda huruf tetap dianggap sama', () => {
    expect(currentCheck(check({ order_regions: ['TANJUNG - Lamkot'], found: [] }), ['Tanjung'])).not.toBeNull();
  });
});

describe('Hasil mana yang disimpan', () => {
  it('langkah tanpa GPS tidak menghapus hasil yang sudah jelas', () => {
    const blank = check({ result: 'BELUM', reason: 'TANPA_GPS', found: [] });
    expect(mergeCheck(check(), blank)).toEqual(check());
    expect(mergeCheck(away(), blank)).toEqual(away());
    expect(mergeCheck(null, blank)).toEqual(blank);
  });
  it('tempat yang sudah terbukti Sesuai tidak berubah karena langkah berikutnya ditekan dari jauh', () => {
    expect(mergeCheck(check(), away({ progress: 'PICKED_UP' }))).toEqual(check());
  });
  it('Berbeda menjadi Sesuai begitu driver benar-benar di lokasi', () => {
    expect(mergeCheck(away({ chosen: 'Tanjung' }), check())).toEqual(check());
  });
  it('pilihan driver tidak hilang oleh pemeriksaan berikutnya', () => {
    const chosen = check({ found: ['Sidoharjo'], order_regions: ['Tanjung'], distance_m: 3003, chosen: 'Sidoharjo', repriced: moved });
    expect(mergeCheck(chosen, check({ order_regions: ['Sidoharjo'], found: ['Sidoharjo'], distance_m: 0 }))).toEqual(chosen);
    expect(mergeCheck(away({ chosen: 'Tanjung' }), away({ distance_m: 900 }))).toEqual(away({ chosen: 'Tanjung' }));
  });
  it('pilihan baru menggantikan yang lama dan tetap ingat region serta ongkir awal', () => {
    const first = check({ found: ['Sidoharjo'], chosen: 'Sidoharjo', repriced: moved });
    const again = check({ result: 'BERBEDA', order_regions: ['Sidoharjo'], found: ['Made'], chosen: 'Made', repriced: { from: 'Sidoharjo', to: 'Made', delivery_fee_before: 7000, delivery_fee_after: 9000 } });
    expect(mergeCheck(first, again).repriced).toEqual({ from: 'Tanjung', to: 'Made', delivery_fee_before: 7000, delivery_fee_after: 9000 });
    const back = check({ result: 'BERBEDA', order_regions: ['Sidoharjo'], found: ['Tanjung'], chosen: 'Tanjung', repriced: { from: 'Sidoharjo', to: 'Tanjung', delivery_fee_before: 7000, delivery_fee_after: 7000 } });
    expect(mergeCheck(first, back)).toMatchObject({ chosen: 'Tanjung' });
    expect(mergeCheck(first, back).repriced).toBeUndefined();
  });
  it('region yang diganti dua kali tetap ingat region awal, walau hasil lama gugur saat region dipindah', () => {
    const known = check({ found: ['Sidoharjo'], chosen: 'Sidoharjo', repriced: moved });
    const next = check({ result: 'BERBEDA', order_regions: ['Sidoharjo'], found: ['Made'], chosen: 'Made', repriced: { from: 'Sidoharjo', to: 'Made', delivery_fee_before: 7000, delivery_fee_after: 9000 } });
    const order = { status: 'GOING_TO_PICKUP', pricingSnapshot: null, pickupSnapshot: { region_name: 'Made' }, destinationSnapshot: { region_name: 'Kepatihan', region_checks: {} } };
    expect((withRegionCheck(order, next, known)['region_checks'] as Record<string, RegionCheck>).ASAL!.repriced).toMatchObject({ from: 'Tanjung', to: 'Made', delivery_fee_before: 7000, delivery_fee_after: 9000 });
  });
});

describe('Tempat yang belum punya region', () => {
  const none = check({ result: 'BELUM', reason: 'TANPA_REGION', order_regions: [], found: ['Sidoharjo'] });
  it('alasannya tetap terbaca, dan posisinya dinilai begitu region diisi', () => {
    expect(currentCheck(none, [])).toEqual(none);
    expect(currentCheck(none, ['Sidoharjo'])).toMatchObject({ result: 'SESUAI', reason: undefined });
    expect(currentCheck(none, ['Tanjung'])).toBeNull();
  });
});

describe('Satu titik hanya terhitung sebagai satu outlet', () => {
  const swapped = check({ found: ['Sidoharjo'], other_region: 'Sidoharjo', distance_m: 4400 });
  const order = (checks: Record<string, RegionCheck>, extra = ['Sidoharjo']) => ({
    status: 'GOING_TO_CUSTOMER', pricingSnapshot: null, pickupSnapshot: { region_name: 'Tanjung', additional: extra.map((region_name) => ({ region_name })), picked_stops: extra.length + 1 },
    destinationSnapshot: { region_name: 'Kepatihan', region_checks: checks },
  });
  const results = (value: ReturnType<typeof order>) => regionPlacesView(value).map((place) => place.check?.result ?? null);
  const second = (over: Partial<RegionCheck> = {}) => check({ place_index: 1, order_regions: ['Sidoharjo'], found: ['Sidoharjo'], distance_m: 0, ...over });

  it('Tiba di dua outlet ditekan di titik yang sama: outlet yang tidak pernah didatangi tertulis Berbeda', () => {
    const both = order({ ASAL: swapped, ASAL_1: second() });
    expect(results(both)).toEqual(['BERBEDA', 'SESUAI', null]);
    expect(regionFlags(both)).toEqual(['BERBEDA']);
    expect(regionCheckView(regionPlacesView(both)[0]!.check, 'LEWAT', 'STAFF')).toMatchObject({ label: 'Berbeda', detail: 'Posisi Terbaca Di Sidoharjo, 4,4 km Dari Region Order' });
  });
  it('dua outlet didatangi terbalik tetap Sesuai dua-duanya', () => {
    expect(results(order({ ASAL: swapped, ASAL_1: second({ found: ['Tanjung'], other_region: 'Tanjung', distance_m: 4400 }) }))).toEqual(['SESUAI', 'SESUAI', null]);
    expect(results(order({ ASAL: swapped }))).toEqual(['SESUAI', null, null]);
    expect(results(order({ ASAL: swapped, ASAL_1: second({ early: true }) }))).toEqual(['SESUAI', 'SESUAI', null]);
  });
  it('dua outlet lain di region itu: masih ada satu yang belum ditekan di sana', () => {
    expect(results(order({ ASAL: swapped, ASAL_1: second() }, ['Sidoharjo', 'Sidoharjo']))).toEqual(['SESUAI', 'SESUAI', null, null]);
    expect(results(order({ ASAL: swapped, ASAL_1: second(), ASAL_2: second({ place_index: 2 }) }, ['Sidoharjo', 'Sidoharjo']))).toEqual(['BERBEDA', 'SESUAI', 'SESUAI', null]);
  });
  it('yang tersimpan sama dengan yang terbaca, jadi saringan dan tanda di daftar cocok', () => {
    const stored = withRegionCheck(order({ ASAL: swapped }), second(), null)['region_checks'] as Record<string, RegionCheck>;
    expect(stored).toMatchObject({ ASAL: { result: 'BERBEDA', other_region: 'Sidoharjo' }, ASAL_1: { result: 'SESUAI' } });
    // Setelah itu outlet kedua ternyata diambil di Tanjung: urutannya memang terbalik.
    const later = withRegionCheck(order(stored), second({ found: ['Tanjung'], other_region: 'Tanjung', distance_m: 4400 }), stored['ASAL_1']!)['region_checks'];
    expect(later).toMatchObject({ ASAL: { result: 'SESUAI' }, ASAL_1: { result: 'SESUAI', other_region: 'Tanjung' } });
  });
});

describe('Tombol yang ditekan di jalan, sebelum driver menekan Tiba', () => {
  const spot = { latitude: -7.1, longitude: 112.4 };
  it('pemeriksaan saat Tiba lebih dipercaya daripada tombol di jalan', () => {
    expect(mergeCheck(check({ via: 'TOMBOL', early: true }), away())).toEqual(away());
    expect(mergeCheck(check({ via: 'TOMBOL', early: true }), check({ result: 'BELUM', reason: 'TANPA_GPS', found: [] }))).toMatchObject({ result: 'SESUAI' });
  });
  it('region yang sudah diganti lewat tombol tetap tercatat setelah terbukti saat Tiba', () => {
    const early = check({ via: 'TOMBOL', early: true, found: ['Sidoharjo'], chosen: 'Sidoharjo', repriced: moved });
    const kept = mergeCheck(early, check({ order_regions: ['Sidoharjo'], found: ['Sidoharjo'], distance_m: 0 }));
    expect(kept).toMatchObject({ result: 'SESUAI', chosen: 'Sidoharjo', repriced: moved });
    expect(kept.early).toBeUndefined();
  });
  it('driver ditanya sekali per tempat: jawaban di jalan hanya berlaku di titik itu', () => {
    expect(settledHere(null, spot)).toBe(false);
    expect(settledHere(away(), spot)).toBe(false);
    expect(settledHere(check(), spot)).toBe(true);
    expect(settledHere(away({ chosen: 'Tanjung' }), spot)).toBe(true);
    const answered = away({ chosen: 'Tanjung', early: true, ...spot });
    expect(settledHere(answered, { latitude: -7.102, longitude: 112.4 })).toBe(true);
    expect(settledHere(answered, { latitude: -7.12, longitude: 112.4 })).toBe(false);
    expect(settledHere(check({ early: true, ...spot }), { latitude: -7.12, longitude: 112.4 })).toBe(false);
  });
});

describe('Tanda di daftar Order Admin', () => {
  const order = (checks: Record<string, RegionCheck>) => ({ status: 'COMPLETED', pricingSnapshot: null, pickupSnapshot: { region_name: 'Sidoharjo' }, destinationSnapshot: { region_name: 'Tanjung', region_checks: checks } });
  it('Berbeda lebih dulu, lalu Diganti, dan order yang wajar tanpa tanda', () => {
    const replaced = away({ chosen: 'Sidoharjo', repriced: moved });
    const kept = away({ target: 'TUJUAN', chosen: 'Tanjung' });
    expect(regionFlags(order({ ASAL: replaced }))).toEqual(['DIGANTI']);
    expect(regionFlags(order({ TUJUAN: kept }))).toEqual(['BERBEDA']);
    expect(regionFlags(order({ ASAL: replaced, TUJUAN: kept }))).toEqual(['BERBEDA', 'DIGANTI']);
    expect(regionFlags(order({ TUJUAN: check({ target: 'TUJUAN' }) }))).toEqual([]);
    expect(regionFlags(order({}))).toEqual([]);
  });
});

describe('Ganti Outlet atau Hapus Tempat', () => {
  const checks = { ASAL: check(), ASAL_1: check({ order_regions: ['Made'] }), ASAL_2: check({ order_regions: ['Sidoharjo'] }), TUJUAN: check({ target: 'TUJUAN' }) };
  it('tempat yang diganti divalidasi ulang', () => {
    expect(Object.keys(afterPlaceChange(checks, 'ASAL', 1, false))).toEqual(['ASAL', 'ASAL_2', 'TUJUAN']);
    expect(Object.keys(afterPlaceChange(checks, 'TUJUAN', 0, false))).toEqual(['ASAL', 'ASAL_1', 'ASAL_2']);
  });
  it('tempat yang dihapus menggeser hasil tempat sesudahnya', () => {
    const left = afterPlaceChange(checks, 'ASAL', 1, true);
    expect(Object.keys(left)).toEqual(['ASAL', 'ASAL_1', 'TUJUAN']);
    expect(left.ASAL_1!.order_regions).toEqual(['Sidoharjo']);
  });
});

describe('Tulisan di kartu', () => {
  const driver = (value: RegionCheck | null, phase: 'NANTI' | 'SEKARANG' | 'LEWAT' = 'SEKARANG') => regionCheckView(value, phase, 'DRIVER');
  const staff = (value: RegionCheck | null, phase: 'NANTI' | 'SEKARANG' | 'LEWAT' = 'LEWAT') => regionCheckView(value, phase, 'STAFF');

  it('jarak ditulis dalam meter atau kilometer', () => {
    expect([12, 999, 1000, 3003, 12_340].map(distanceText)).toEqual(['12 m', '999 m', '1,0 km', '3,0 km', '12,3 km']);
  });
  it('tempat yang belum dituju bukan Belum Divalidasi', () => {
    expect(driver(null, 'NANTI')).toEqual({ label: 'Belum Sampai', tone: 'neutral', detail: null });
    expect(driver(null)).toEqual({ label: 'Belum Divalidasi', tone: 'neutral', detail: null });
  });
  it('Sesuai di dalam region dan di tepi region', () => {
    expect(driver(check({ distance_m: 0 }))).toEqual({ label: 'Sesuai', tone: 'success', detail: null });
    expect(driver(check({ found: ['Sidoharjo'], distance_m: 205 })).detail).toBe('205 m Dari Batas Region, Masih Dalam Toleransi 500 m');
    expect(driver(check({ found: ['Sidoharjo'], distance_m: 900, other_region: 'Sidoharjo' })).detail).toBe('Posisi Di Region Outlet Lain: Sidoharjo');
  });
  it('Admin tahu bila Sesuai hanya diperiksa di jalan', () => {
    expect(staff(check({ distance_m: 0, early: true })).detail).toBe('Diperiksa Sebelum Tiba');
    expect(staff(check({ found: [], distance_m: 205, early: true })).detail).toBe('205 m Dari Batas Region, Masih Dalam Toleransi 500 m. Diperiksa Sebelum Tiba');
    expect(driver(check({ distance_m: 0, early: true })).detail).toBeNull();
  });
  it('region yang diganti driver: Sesuai bagi driver, Diganti Driver bagi Admin', () => {
    const value = check({ found: ['Sidoharjo'], distance_m: 3003, chosen: 'Sidoharjo', repriced: moved });
    expect(driver(value)).toEqual({ label: 'Sesuai', tone: 'success', detail: 'Region Diganti Dari Tanjung' });
    expect(staff(value)).toEqual({ label: 'Diganti Driver', tone: 'warning', detail: 'Tanjung → Sidoharjo. Posisi 3,0 km Dari Tanjung' });
  });
  it('driver memastikan region order walau posisinya berbeda', () => {
    const value = away({ chosen: 'Tanjung' });
    expect(driver(value)).toEqual({ label: 'Dikonfirmasi', tone: 'warning', detail: 'Posisi Terbaca Di Sidoharjo, 3,0 km Dari Region Order' });
    expect(staff(value)).toMatchObject({ label: 'Dikonfirmasi Driver', tone: 'warning' });
  });
  it('Berbeda yang belum dipilih, dan pilihan yang belum bisa mengganti region', () => {
    expect(driver(away())).toEqual({ label: 'Berbeda', tone: 'danger', detail: 'Posisi Terbaca Di Sidoharjo, 3,0 km Dari Region Order' });
    expect(staff(away({ chosen: 'Sidoharjo', not_moved: 'BELUM_ADA_TARIF' })).detail).toBe('Driver Memilih Sidoharjo, Belum Diganti Karena Belum Ada Di Master Ongkir');
    expect(staff(away({ chosen: 'Sidoharjo', not_moved: 'BANYAK_PENERIMA' })).detail).toBe('Driver Memilih Sidoharjo, Belum Diganti Karena Penerima Lebih Dari Satu');
    expect(driver(away({ chosen: 'Sidoharjo', not_moved: 'BELUM_ADA_TARIF' }))).toEqual({ label: 'Dikonfirmasi', tone: 'warning', detail: 'Anda Memilih Sidoharjo, Belum Diganti Karena Belum Ada Di Master Ongkir' });
  });
  it('alasan belum tervalidasi disebut jelas', () => {
    const none = (reason: RegionCheck['reason'], over: Partial<RegionCheck> = {}) => driver(check({ result: 'BELUM', reason, found: [], ...over })).detail;
    expect(none('TANPA_GPS')).toBe('GPS Tidak Terbaca');
    expect(none('GPS_KURANG_AKURAT', { accuracy_m: 800 })).toBe('GPS Kurang Akurat (±800 m)');
    expect(none('TANPA_REGION')).toBe('Region Belum Diisi');
    expect(driver(check({ result: 'TIDAK_DI_PETA', reason: 'REGION_BELUM_DI_PETA', found: [] }))).toEqual({ label: 'Tidak Di Peta', tone: 'neutral', detail: 'Region Order Belum Ada Di Peta Region' });
    expect(driver(check({ result: 'TIDAK_DI_PETA', reason: 'DI_LUAR_PETA', found: [], distance_m: 60_000 })).detail).toBe('Posisi Di Luar Peta Region, 60,0 km Dari Region Order');
  });
  it('hasil lama tanpa alasan dan tanpa jarak tetap terbaca', () => {
    expect(driver(check({ result: 'TIDAK_DI_PETA', found: [] }))).toEqual({ label: 'Tidak Di Peta', tone: 'neutral', detail: null });
    expect(driver(check({ result: 'BELUM', found: [] }))).toEqual({ label: 'Belum Divalidasi', tone: 'neutral', detail: null });
    expect(driver(away({ distance_m: undefined })).detail).toBe('Posisi Terbaca Di Sidoharjo');
  });
});

describe('Sebutan tempat', () => {
  const [first, second, end] = [{ target: 'ASAL', place_index: 0 }, { target: 'ASAL', place_index: 1 }, { target: 'TUJUAN', place_index: 0 }] as const;
  it('Asal dan Tujuan, bernomor bila outletnya lebih dari satu, dan Lokasi Bantuan untuk Ed-Random', () => {
    expect([first, end].map((place) => regionPlaceWord(place, [first, end]))).toEqual(['Asal', 'Tujuan']);
    expect([first, second, end].map((place) => regionPlaceWord(place, [first, second, end]))).toEqual(['Asal 1', 'Asal 2', 'Tujuan']);
    expect(regionPlaceWord(first, [first])).toBe('Lokasi Bantuan');
  });
});

describe('Pertanyaan dan jawaban di HP driver', () => {
  const rp = (amount: number) => 'Rp' + amount / 1000 + ' ribu';
  const says = (value: RegionCheck) => regionResultText(value, 'Asal', rp);

  it('pertanyaan menyebut region yang terbaca, jaraknya, dan region order', () => {
    expect(regionQuestionText(away())).toBe('Posisi Anda Terbaca Di Sidoharjo, 3,0 km Dari Region Order (Tanjung).');
    expect(regionQuestionText({ found: ['Sidoharjo', 'Made'], order_regions: ['Tanjung'] })).toBe('Posisi Anda Terbaca Di Sidoharjo / Made, Bukan Di Region Order (Tanjung).');
  });
  it('region yang diganti disebut bersama ongkirnya', () => {
    const value = (fee: number) => check({ found: ['Sidoharjo'], distance_m: 3003, chosen: 'Sidoharjo', repriced: { ...moved, delivery_fee_after: fee } });
    expect(says(value(12_000))).toBe('Region Asal Diganti Ke Sidoharjo. Ongkir Rp7 ribu Menjadi Rp12 ribu.');
    expect(says(value(7000))).toBe('Region Asal Diganti Ke Sidoharjo. Ongkir Tetap Rp7 ribu.');
  });
  it('kartu dan Riwayat Admin menulis perubahan ongkir dengan kata yang sama', () => {
    expect(deliveryFeeChangeText(7000, 12_000, rp)).toBe('Ongkir Rp7 ribu Menjadi Rp12 ribu');
    expect(deliveryFeeChangeText(7000, 7000, rp)).toBe('Ongkir Tetap Rp7 ribu');
  });
  it('region order yang dipastikan driver, dan pilihan yang belum bisa mengganti region', () => {
    expect(says(away({ chosen: 'Tanjung' }))).toBe('Region Asal Tetap Tanjung. Jawaban Anda Dicatat Untuk Admin.');
    expect(says(away({ chosen: 'Sidoharjo', not_moved: 'BELUM_ADA_TARIF' }))).toBe('Region Asal Tetap Tanjung Karena Sidoharjo Belum Ada Di Master Ongkir. Pilihan Anda Dicatat Untuk Admin.');
    expect(says(away({ chosen: 'Sidoharjo', not_moved: 'BANYAK_PENERIMA' }))).toBe('Region Asal Tetap Tanjung Karena Penerima Lebih Dari Satu. Pilihan Anda Dicatat Untuk Admin.');
  });
  it('Sesuai, dan alasan bila belum bisa divalidasi', () => {
    expect(says(check({ distance_m: 0 }))).toBe('Region Asal Sesuai: Tanjung.');
    expect(says(check({ found: ['Sidoharjo'], distance_m: 205 }))).toBe('Region Asal Sesuai: Tanjung. 205 m Dari Batas Region, Masih Dalam Toleransi 500 m.');
    expect(says(check({ found: ['Sidoharjo'], distance_m: 900, other_region: 'Sidoharjo' }))).toBe('Region Asal Sesuai: Sidoharjo. Posisi Di Region Outlet Lain: Sidoharjo.');
    expect(says(check({ result: 'BELUM', reason: 'GPS_KURANG_AKURAT', accuracy_m: 1400, found: [] }))).toBe('Region Asal Belum Divalidasi: GPS Kurang Akurat (±1,4 km). Coba Lagi Di Tempat Terbuka.');
    expect(says(check({ result: 'BELUM', reason: 'TANPA_REGION', order_regions: [] }))).toBe('Region Asal Belum Divalidasi: Region Belum Diisi.');
    expect(says(check({ result: 'TIDAK_DI_PETA', reason: 'REGION_BELUM_DI_PETA', found: [] }))).toBe('Region Asal Belum Bisa Divalidasi: Region Order Belum Ada Di Peta Region. Posisi Anda Tetap Dicatat.');
    expect(says(check({ result: 'TIDAK_DI_PETA', reason: 'DI_LUAR_PETA', found: [], distance_m: 60_000 }))).toBe('Region Asal Belum Bisa Divalidasi: Posisi Di Luar Peta Region, 60,0 km Dari Region Order. Posisi Anda Tetap Dicatat.');
  });
  it('region yang dikembalikan ke semula dibaca Sesuai, bukan Berbeda', () => {
    expect(says(check({ result: 'SESUAI', order_regions: ['Sidoharjo'], found: ['Tanjung'], chosen: 'Tanjung', distance_m: 0 }))).toBe('Region Asal Sesuai: Tanjung.');
  });
  it('Berbeda yang belum dijawab tetap disebut apa adanya', () => {
    expect(says(away())).toBe('Region Asal Berbeda: Posisi Terbaca Di Sidoharjo, 3,0 km Dari Region Order.');
  });
});

describe('Riwayat order', () => {
  it('menyebut region yang diganti, dipastikan, atau belum bisa diganti', () => {
    expect(regionEventText({ target: 'ASAL', place_index: 0, from: 'Tanjung', to: 'Sidoharjo' })).toBe('Region Asal Diganti Driver: Tanjung → Sidoharjo');
    expect(regionEventText({ target: 'ASAL', place_index: 1, from: 'Tanjung', to: 'Sidoharjo' })).toBe('Region Asal 2 Diganti Driver: Tanjung → Sidoharjo');
    expect(regionEventText({ target: 'TUJUAN', place_index: 0, from: 'Tanjung', to: 'Tanjung', kept: true, found: ['Sidoharjo'] })).toBe('Region Tujuan Dipastikan Driver: Tanjung (Posisi Terbaca Di Sidoharjo)');
    expect(regionEventText({ target: 'TUJUAN', place_index: 0, from: 'Tanjung', to: 'Sidoharjo', not_moved: 'BANYAK_PENERIMA' })).toBe('Driver Memilih Region Tujuan Sidoharjo, Region Order Tetap Tanjung');
  });
  it('menyebut tempat seperti di kartu: outlet bernomor, Ed-Random Lokasi Bantuan', () => {
    const event = { target: 'ASAL', place_index: 0, from: 'Tanjung', to: 'Sidoharjo' } as const;
    expect(regionEventText(event, [{ target: 'ASAL', place_index: 0 }, { target: 'ASAL', place_index: 1 }, { target: 'TUJUAN', place_index: 0 }])).toBe('Region Asal 1 Diganti Driver: Tanjung → Sidoharjo');
    expect(regionEventText(event, [{ target: 'ASAL', place_index: 0 }])).toBe('Region Lokasi Bantuan Diganti Driver: Tanjung → Sidoharjo');
  });
});
