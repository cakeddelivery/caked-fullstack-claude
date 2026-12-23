import { describe, expect, it } from 'vitest';
import { findWhen } from '../src/shared/order-chat/when.js';

/** Selasa, 22 Des 2026 10.00 WIB. */
const NOW = new Date('2026-12-22T10:00:00+07:00');
const at = (text: string, now = NOW) => findWhen(text, now)?.at ?? null;

describe('Waktu di chat menjadi jadwal WIB', () => {
  it.each([
    ['besok jam 5 pagi', '2026-12-23T05:00'],
    ['jemput besok pagi jam 6', '2026-12-23T06:00'],
    ['bsk jm 6.30 pagi', '2026-12-23T06:30'],
    ['06.30 besok', '2026-12-23T06:30'],
    ['besok 06:30', '2026-12-23T06:30'],
    ['jam 3 sore', '2026-12-22T15:00'],
    ['jam 15.00', '2026-12-22T15:00'],
    ['jam 12 siang', '2026-12-22T12:00'],
    ['jam 1 siang', '2026-12-22T13:00'],
    ['nanti jam 7 malam', '2026-12-22T19:00'],
    ['ntar malem jam 8', '2026-12-22T20:00'],
    ['pukul 19.30 wib', '2026-12-22T19:30'],
    ['hari kamis jam 6 pagi', '2026-12-24T06:00'],
    ['kamis depan jam 6 pagi', '2026-12-31T06:00'],
    ['minggu jam 9 pagi', '2026-12-27T09:00'],
    ['tgl 24 desember jam 8 pagi', '2026-12-24T08:00'],
    ['tanggal 2 januari 2027 pukul 04.00', '2027-01-02T04:00'],
    ['tgl 5 jam 8 pagi', '2027-01-05T08:00'],
    ['24/12/2026 jam 08.00', '2026-12-24T08:00'],
    ['24/12 jam 8 pagi', '2026-12-24T08:00'],
    ['lusa jam 7 pagi', '2026-12-24T07:00'],
    ['besok lusa jam 7 pagi', '2026-12-24T07:00'],
    ['setengah 8 malam', '2026-12-22T19:30'],
    ['besok jam setengah 7 pagi', '2026-12-23T06:30'],
    ['sesuk jam 5 isuk', '2026-12-23T05:00'],
    ['mengko jam 4 sore', '2026-12-22T16:00'],
    ['jam 7 pagi besok', '2026-12-23T07:00'],
    ['jam 3 subuh besok', '2026-12-23T03:00'],
  ])('%s', (text, expected) => {
    expect(at(text)).toBe(expected);
  });

  it('jam tanpa pagi/sore memilih waktu berikutnya yang masuk akal dan menandainya', () => {
    expect(findWhen('jam 3', NOW)).toMatchObject({ at: '2026-12-22T15:00', sure: false });
    expect(findWhen('besok jam 9', NOW)).toMatchObject({ at: '2026-12-23T09:00', sure: false });
    expect(findWhen('jam 7', NOW)).toMatchObject({ at: '2026-12-22T19:00', sure: false });
    expect(findWhen('jam 11', NOW)).toMatchObject({ at: '2026-12-22T11:00', sure: false });
    expect(findWhen('besok jam 5 pagi', NOW)).toMatchObject({ sure: true });
  });
  it('jam yang hari ini sudah lewat pindah ke besok dan ditandai', () => {
    expect(findWhen('jam 8 pagi', NOW)).toMatchObject({ at: '2026-12-23T08:00', sure: false });
  });
  it('hanya hari atau bagian hari: teksnya dikenali tetapi jam tidak dikarang', () => {
    expect(findWhen('besok pagi', NOW)).toMatchObject({ at: null, date: '2026-12-23', text: 'besok pagi' });
    expect(findWhen('nanti sore', NOW)).toMatchObject({ at: null, date: '2026-12-22' });
    expect(findWhen('jemput sekarang ya', NOW)).toMatchObject({ at: null, now: true, text: 'sekarang' });
    expect(findWhen('skrg', NOW)).toMatchObject({ at: null, now: true });
  });
  it('memberi tahu letak teksnya supaya tidak ikut terbaca sebagai alamat', () => {
    const text = 'ke bandara juanda besok jam 5 pagi 4 orang';
    const found = findWhen(text, NOW)!;
    expect(text.slice(found.start, found.end)).toBe('besok jam 5 pagi');
    const label = 'SDN Made 1 jam 12 siang, antar pulang';
    const noon = findWhen(label, NOW)!;
    expect(label.slice(noon.start, noon.end)).toBe('jam 12 siang');
  });
  it.each(['beli jam dinding 1', 'jam tangan anak', 'nasi 2 porsi', 'sudah 1 jam', 'sudah nunggu 1 jam 5 menit', 'jl senin 5', 'rt 02 rw 01', 'no 12.30', 'jumat berkah', 'Rp 15.000', '0812.0000.0001', 'jam 25', 'blok 5 no 7', 'Pasar Minggu', 'level 5', ''])('bukan waktu pesanan: %s', (text) => {
    expect(at(text)).toBeNull();
  });
  it('titik di akhir kalimat bukan bagian jamnya', () => {
    expect(at('lokasi jl sunan giri 12, besok jam 9. Dimas')).toBe('2026-12-23T09:00');
    expect(at('jemput besok jam 5 pagi. 4 orang')).toBe('2026-12-23T05:00');
    expect(at('besok jam 9.30. terima kasih')).toBe('2026-12-23T09:30');
  });
  it('nomor RT, rumah, atau blok di depan kata pagi bukan jamnya', () => {
    expect(at('jemput di desa Balongwangi rt 2 pagi jam 7 besok')).toBe('2026-12-23T07:00');
    expect(at('jl mawar no 5 sore jam 4')).toBe('2026-12-22T16:00');
  });
  it('"senin depan" yang harinya sudah lewat minggu ini berarti senin terdekat', () => {
    expect(at('senin depan jam 9 pagi')).toBe('2026-12-28T09:00');
    expect(at('kamis depan jam 9 pagi')).toBe('2026-12-31T09:00');
  });
  it('"minggu pagi jam 8" adalah hari Minggu', () => {
    expect(at('bersih rumah minggu pagi jam 8')).toBe('2026-12-27T08:00');
  });
  it('waktu relatif dihitung dari sekarang', () => {
    expect(at('30 menit lagi ya')).toBe('2026-12-22T10:30');
    expect(at('jemput 1 jam lagi')).toBe('2026-12-22T11:00');
    expect(at('setengah jam lagi')).toBe('2026-12-22T10:30');
  });
  it('isi label "Jam jemput" boleh hanya angka jamnya', () => {
    expect(findWhen('09.00', NOW)).toBeNull();
    expect(findWhen('13.00', NOW, { label: true })?.at).toBe('2026-12-22T13:00');
    expect(findWhen('06.30 besok', NOW, { label: true })?.at).toBe('2026-12-23T06:30');
    expect(findWhen('skrng', NOW, { label: true })).toMatchObject({ at: null, now: true });
  });
  it('tanggal yang tidak ada di kalender tidak dikarang', () => {
    expect(at('tgl 31 februari jam 8 pagi')).toBeNull();
  });
  it('lewat tengah malam tetap memakai tanggal WIB', () => {
    const late = new Date('2026-12-22T23:30:00+07:00');
    expect(at('besok jam 5 pagi', late)).toBe('2026-12-23T05:00');
    expect(at('jam 12 malam', NOW)).toBe('2026-12-23T00:00');
  });
});
