import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mentionsRegion, readRegion, regionIndex } from '../src/shared/order-chat/regions.js';

/** Master Ongkir yang sebenarnya (data publik): "Desa|Kecamatan|Kabupaten" dan "|L" untuk LAMKOT. */
const rows = readFileSync('tests/fixtures/regions.txt', 'utf8').trim().split('\n').map((line) => line.split('|'));
const names = rows.map(([desa, kecamatan, kabupaten]) => [desa, kecamatan, kabupaten].join(', '));
const lamkot = rows.filter((row) => row[3] === 'L').map(([desa, kecamatan, kabupaten]) => [desa, kecamatan, kabupaten].join(', '));
const index = regionIndex(names, lamkot);
const read = (text: string) => readRegion(text, index);
const full = (short: string): string => {
  const name = short.split(', ').length === 3 ? short : short + ', Lamongan';
  if (!names.includes(name)) throw new Error('Nama uji tidak ada di master: ' + name);
  return name;
};

describe('Region dari alamat di chat: pasti benar', () => {
  it.each([
    ['jl veteran no 12 sidoharjo', 'Sidoharjo, Lamongan'],
    ['jl raya made gg 3 no 5 ds made', 'Made, Lamongan'],
    ['ds. plosowahyu rt 2 rw 1 dekat balai desa', 'Plosowahyu, Lamongan'],
    ['Dsn. Sawo Ds. Karanglangit', 'Karanglangit, Lamongan'],
    ['desa Sumberjo kec. Pucuk', 'Sumberjo, Pucuk'],
    ['Balai Desa Sumberjo Sarirejo', 'Sumberjo, Sarirejo'],
    ['tambakrigadung tikung gg pertama kiri jalan', 'Tambakrigadung, Tikung'],
    ['Dsn Beru Ds. Rejosari Deket rmh pak RT', 'Rejosari, Deket'],
    ['Perum Deket Permai blok A2 Deket Wetan', 'Deket Wetan, Deket'],
    ['Perum Tambora blok F2', 'Perum Tambora, Tikung'],
    ['Gang Himalaya no 4', 'Gang Himalaya, Lamongan'],
    ['Sukorejo Turi', 'Sukorejo, Turi'],
    ['ds sukorejo, kecamatan turi', 'Sukorejo, Turi'],
    ['Sidokelar Paciran', 'Sidokelar, Paciran'],
    ['Sidokumpul Kec Sambeng', 'Sidokumpul, Sambeng'],
    ['Paciran', 'Paciran, Paciran'],
    ['Babat', 'Babat, Babat'],
    ['jl ki sarmidi 21 tumenggungan', 'Tumenggungan, Lamongan'],
    ['omah pojok kidul lapangan Kebet', 'Kebet, Lamongan'],
    ['tanjung omahe bu kaji Romlah', 'Tanjung, Lamongan'],
    ['Driyorejo Gresik', 'Driyorejo, Driyorejo, Gresik'],
    ['Perak Jombang', 'Perak, Perak, Jombang'],
    ['ds. Gelap kec. Laren', 'Gelap, Laren'],
    ['desa Titik Sekaran', 'Titik, Sekaran'],
  ])('%s', (text, expected) => {
    expect(read(text)).toMatchObject({ name: full(expected), sure: true });
  });

  it.each([
    ['banjar mendalan gg 5', 'Banjarmendalan, Lamongan'],
    ['Bandjarmendalan gg 5', 'Banjarmendalan, Lamongan'],
    ['ploso wahyu rt 1', 'Plosowahyu, Lamongan'],
    ['Tambak Rigadung', 'Tambakrigadung, Tikung'],
    ['DEKET WETAN RT.02/RW.01', 'Deket Wetan, Deket'],
    ['Sukorejo, Turi, Lamongan', 'Sukorejo, Turi'],
    ['Dukuh Agung Tikung', 'Dukuhagung, Tikung'],
    ['kel. tumengungan rt 3', 'Tumenggungan, Lamongan'],
  ])('ejaan terpisah, lama, atau kapital: %s', (text, expected) => {
    expect(read(text)).toMatchObject({ name: full(expected), sure: true });
  });
});

describe('Region diisi tetapi ditandai Perlu Dicek', () => {
  it('nama desa kembar memilih LAMKOT, lalu Kecamatan Lamongan, dan menyebut pilihan lain', () => {
    const sukorejo = read('Sukorejo gg mawar 2');
    expect(sukorejo).toMatchObject({ name: full('Sukorejo, Lamongan'), sure: false });
    expect(sukorejo.candidates).toEqual([full('Sukorejo, Lamongan'), full('Sukorejo, Karangbinangun'), full('Sukorejo, Turi')]);
    expect(sukorejo.reason).toContain('Turi');
    expect(read('Rumah pak Hadi Ds Sendangrejo (timur masjid)')).toMatchObject({ name: full('Sendangrejo, Lamongan'), sure: false });
  });
  it.each([
    ['perum made karya blok d 8', 'Made, Lamongan'],
    ['perumnas made blok L no 4', 'Made, Lamongan'],
    ['SDN Made 1', 'Made, Lamongan'],
    ['Alfamart Sukomulyo', 'Sukomulyo, Lamongan'],
    ['ds sidohrjo gg 2', 'Sidoharjo, Lamongan'],
    ['desa plosowayu', 'Plosowahyu, Lamongan'],
    ['kel. tumegungn rt 3', 'Tumenggungan, Lamongan'],
  ])('%s', (text, expected) => {
    const result = read(text);
    expect(result).toMatchObject({ name: full(expected), sure: false });
    expect(result.reason).toBeTruthy();
  });
});

describe('Region tidak diisi bila tidak pasti', () => {
  it.each([
    'jl lamongrejo 45', 'jl sunan drajat 88', 'Jl. Veteran gang 1 no 3', 'perum graha indah D5', 'SMAN 2 Lamongan ruang guru', 'stasiun lamongan', 'RSUD dr Soetomo Surabaya', 'bandara juanda',
    'Stasiun Pasar Turi Surabaya', 'pak Bambang jl mastrip 5', 'bu Made jl andansari 9', 'jemput di titik biasa', 'rumah pojok dekat tugu', 'soko omah nang kampus', 'mau pesen ayam panggang', 'es puter',
    'ayam bangkok 2', 'soto babat 1', 'wajik ketan 3', 'mie godog 2', 'nasi padang', 'martabak bandung', 'kunci motor', 'Kos griya ayu jl sunan giri 3 kamar 7', 'BPN Lamongan', 'jl gajah mada 10', '',
  ])('%s', (text) => {
    expect(read(text)).toMatchObject({ name: null });
  });
  it('nama jalan besar memberi saran saja, bukan isian', () => {
    expect(read('Jl Raya Mantup')).toMatchObject({ name: null, candidates: [full('Mantup, Mantup')] });
  });
  it('desa kembar di luar Kecamatan Lamongan tidak ditebak', () => {
    const result = read('desa sidomulyo');
    expect(result.name).toBeNull();
    expect(result.candidates).toEqual([full('Sidomulyo, Deket'), full('Sidomulyo, Mantup'), full('Sidomulyo, Modo')]);
    expect(result.reason).toContain('3');
  });
  it('hanya menyebut kecamatan: tidak ditebak desanya', () => {
    expect(read('kecamatan modo')).toMatchObject({ name: null });
    expect(read('Tikung')).toMatchObject({ name: null });
    expect(read('daerah Deket')).toMatchObject({ name: null });
  });
  it('desa di luar Kabupaten Lamongan hanya diisi bila kecamatan atau kabupatennya disebut', () => {
    expect(read('jl mawar 5 Bungah')).toMatchObject({ name: null });
    expect(read('Bungah Gresik')).toMatchObject({ name: full('Bungah, Bungah, Gresik') });
  });
  it('salah ketik yang mirip dua desa tidak ditebak', () => {
    expect(read('ds sidomuly')).toMatchObject({ name: null });
  });
});

describe('Bentuk data lain', () => {
  it('master dengan nama satu bagian tetap dikenali, nama terpanjang menang', () => {
    const simple = regionIndex(['Lamongan', 'Lamongan Kota', 'Kota Barat', 'Kota Timur']);
    expect(readRegion('antar ke Lamongan Kota ya', simple).name).toBe('Lamongan Kota');
    expect(readRegion('Jl. Uji 1, Kota Barat', simple).name).toBe('Kota Barat');
    expect(readRegion('Kota Baratdaya', simple).name).toBeNull();
  });
  it('master kosong tidak menghasilkan apa pun', () => {
    // Region LAMKOT yang ditulis tanpa kecamatan dan kabupaten tidak membuat desa lain dianggap di luar Lamongan.
    expect(readRegion('ds sukodadi', regionIndex(['Kota Barat', 'Sukodadi, Sukodadi, Lamongan'], ['Kota Barat'])).name).toBe('Sukodadi, Sukodadi, Lamongan');
    expect(readRegion('ds made', regionIndex([]))).toEqual({ name: null, sure: false, reason: null, candidates: [] });
  });
  it('mentionsRegion memberi tahu apakah sepotong teks menyebut desa', () => {
    expect(mentionsRegion('Sukorejo gg mawar 2', index)).toBe(true);
    expect(mentionsRegion('nasi goreng 2', index)).toBe(false);
    expect(mentionsRegion('mau pesen nasi', index)).toBe(false);
  });
  it('cukup cepat untuk dijalankan setiap kali form dibaca', () => {
    readRegion('ds made', index);
    const started = performance.now();
    for (let round = 0; round < 200; round++) readRegion('jl veteran no 12 gang mawar rt 02 rw 03 kelurahan sidohrjo dekat masjid agung ' + round, index);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});
