import { describe, expect, it } from 'vitest';
import { isProgressEvent } from '../src/shared/order-progress.js';
import { partnerSteps, progressSteps, progressWindow } from '../src/web/views/order-progress.js';

// Cak Ed, 22 Des 2026: progress order tampil mendatar, paling banyak 5 langkah, langkah aktif di tengah, dan namanya umum (tanpa nama outlet).
const at = (minute: number): string => '2026-12-22T03:' + String(minute).padStart(2, '0') + ':00.000Z';
const names = (steps: { short: string }[]): string[] => steps.map((step) => step.short);
const states = (steps: { state: string }[]): string[] => steps.map((step) => step.state);

describe('Langkah yang tampil mendatar', () => {
  const row = (count: number, current: number) => Array.from({ length: count }, (_, index) => ({ id: index + 1, state: index < current ? 'done' as const : index === current ? 'current' as const : 'idle' as const }));
  const shown = (count: number, current: number): number[] => progressWindow(row(count, current)).items.map((item) => item.id);

  it('tampil semua bila lima atau kurang', () => {
    expect(shown(5, 3)).toEqual([1, 2, 3, 4, 5]);
    expect(progressWindow(row(5, 3))).toMatchObject({ before: 0, after: 0 });
  });
  it('langkah aktif berada di tengah, urutan ke-3', () => {
    expect(shown(7, 3)).toEqual([2, 3, 4, 5, 6]);
    expect(progressWindow(row(7, 3))).toMatchObject({ before: 1, after: 1 });
    expect(shown(13, 6)).toEqual([5, 6, 7, 8, 9]);
  });
  it('di awal dan di akhir tetap lima langkah penuh', () => {
    expect(shown(7, 0)).toEqual([1, 2, 3, 4, 5]);
    expect(shown(7, 6)).toEqual([3, 4, 5, 6, 7]);
  });
  it('order selesai menampilkan lima langkah terakhir', () => {
    expect(progressWindow(row(7, 7)).items.map((item) => item.id)).toEqual([3, 4, 5, 6, 7]);
  });
});

describe('Nama langkah tiap layanan', () => {
  it('Food memakai Outlet dan jam tiap langkah yang sudah lewat', () => {
    const steps = progressSteps({ status: 'ARRIVED_PICKUP', service_code: 'ED_FOOD', events: [{ status: 'ASSIGNED', at: at(1) }, { status: 'GOING_TO_PICKUP', at: at(2) }, { status: 'ARRIVED_PICKUP', at: at(3) }] });
    expect(names(steps)).toEqual(['Order Diterima', 'Menuju Outlet', 'Tiba Di Outlet', 'Pesanan Diambil', 'Menuju Pelanggan', 'Tiba Di Pelanggan', 'Selesai']);
    expect(states(steps)).toEqual(['done', 'done', 'current', 'idle', 'idle', 'idle', 'idle']);
    expect(steps.map((step) => step.at)).toEqual([at(1), at(2), at(3), null, null, null, null]);
  });
  it('Shop, Send, Bike, Car, dan Random menyesuaikan', () => {
    const of = (code: string): string[] => names(progressSteps({ status: 'ASSIGNED', service_code: code, events: [] }));
    expect(of('ED_SHOP')).toEqual(['Order Diterima', 'Menuju Toko', 'Tiba Di Toko', 'Pesanan Diambil', 'Menuju Pelanggan', 'Tiba Di Pelanggan', 'Selesai']);
    expect(of('ED_SEND')).toEqual(['Order Diterima', 'Menuju Pengirim', 'Tiba Di Pengirim', 'Barang Diambil', 'Menuju Penerima', 'Tiba Di Penerima', 'Selesai']);
    for (const code of ['ED_BIKE', 'ED_CAR']) expect(of(code)).toEqual(['Order Diterima', 'Menuju Jemputan', 'Tiba Di Jemputan', 'Menuju Tujuan', 'Selesai']);
    expect(of('ED_RANDOM')).toEqual(['Order Diterima', 'Menuju Lokasi', 'Tiba Di Lokasi', 'Dikerjakan', 'Selesai']);
  });
  it('beberapa outlet: nama umum mendatar, nama outlet hanya di tampilan lengkap', () => {
    const steps = progressSteps({
      status: 'GOING_TO_PICKUP', service_code: 'ED_FOOD', stops: { total: 2, picked: 1, names: ['KFC', null] },
      events: [{ status: 'ASSIGNED', at: at(1) }, { status: 'GOING_TO_PICKUP', at: at(2) }, { status: 'ARRIVED_PICKUP', at: at(3) }, { status: 'PICKED_UP', at: at(4) }, { status: 'GOING_TO_PICKUP', at: at(5) }],
    });
    expect(steps).toHaveLength(10);
    expect(steps.map((step) => step.short).join(' ')).not.toContain('KFC');
    expect(steps[1]).toMatchObject({ short: 'Menuju Outlet', full: 'Menuju Alamat KFC', at: at(2), state: 'done' });
    expect(steps[4]).toMatchObject({ short: 'Menuju Outlet', full: 'Menuju Alamat Outlet 2', at: at(5), state: 'current' });
    expect(steps[7]).toMatchObject({ short: 'Menuju Pelanggan', state: 'idle', at: null });
  });
  it('tempat yang ditambah setelah driver sempat berangkat: jam langkah lama tidak dipakai lagi', () => {
    const steps = progressSteps({
      status: 'GOING_TO_PICKUP', service_code: 'ED_FOOD', stops: { total: 2, picked: 1, names: [null, null] },
      events: [{ status: 'ASSIGNED', at: at(1) }, { status: 'GOING_TO_PICKUP', at: at(2) }, { status: 'ARRIVED_PICKUP', at: at(3) }, { status: 'PICKED_UP', at: at(4) }, { status: 'GOING_TO_CUSTOMER', at: at(5) }, { status: 'GOING_TO_PICKUP', at: at(6) }],
    });
    expect(steps.find((step) => step.status === 'GOING_TO_CUSTOMER')).toMatchObject({ state: 'idle', at: null });
  });
  it('belum ada driver: langkah pertama Mencari Driver', () => {
    const steps = progressSteps({ status: 'WAITING_ADMIN', service_code: 'ED_FOOD', events: [{ status: 'WAITING_ADMIN', at: at(1) }] });
    expect(steps[0]).toMatchObject({ short: 'Mencari Driver', state: 'current', at: at(1) });
    expect(steps[1]).toMatchObject({ short: 'Order Diterima', state: 'idle' });
  });
  it('order batal berhenti di langkah terakhir yang terjadi', () => {
    const steps = progressSteps({ status: 'CANCELLED', service_code: 'ED_FOOD', events: [{ status: 'ASSIGNED', at: at(1) }, { status: 'GOING_TO_PICKUP', at: at(2) }, { status: 'CANCELLED', at: at(3) }] });
    expect(names(steps)).toEqual(['Order Diterima', 'Menuju Outlet', 'Dibatalkan']);
    expect(states(steps)).toEqual(['done', 'done', 'stopped']);
  });
  it('order selesai: semua langkah selesai', () => {
    const steps = progressSteps({ status: 'COMPLETED', service_code: 'ED_BIKE', events: [{ status: 'COMPLETED', at: at(9) }] });
    expect(new Set(states(steps))).toEqual(new Set(['done']));
    expect(steps.at(-1)).toMatchObject({ short: 'Selesai', at: at(9) });
  });
});

describe('Order Mitra', () => {
  it('nama rumah sakit dan tempat hanya di tampilan lengkap', () => {
    const steps = partnerSteps([{ label: 'Ambil Sampel Di Mitra', reported_at: at(1) }, { label: 'Tiba di PMI Lamongan', reported_at: null }, { label: 'OTW Mitra', reported_at: null }, { label: 'Selesaikan Pesanan', reported_at: null }]);
    expect(names(steps)).toEqual(['Ambil Sampel', 'Tiba Di Tujuan', 'Menuju Mitra', 'Selesai']);
    expect(states(steps)).toEqual(['done', 'current', 'idle', 'idle']);
    expect(steps[1]!.full).toBe('Tiba di PMI Lamongan');
    expect(names(partnerSteps([{ label: 'ARSY', result: 'ADA', reported_at: at(1) }, { label: 'SUYUDI', reported_at: null }]))).toEqual(['Tempat 1', 'Tempat 2']);
    expect(names(partnerSteps(['Berangkat dari Lamongan', 'Tiba di Prodia Surabaya', 'Kembali ke Lamongan'].map((label) => ({ label, reported_at: null }))))).toEqual(['Berangkat', 'Tiba Di Tujuan', 'Kembali']);
  });
  it('order Mitra yang batal berhenti di tempat terakhir yang dilaporkan', () => {
    const steps = partnerSteps([{ label: 'Ambil Sampel Di Mitra', reported_at: at(1) }, { label: 'Tiba di PMI Lamongan', reported_at: null }], true);
    expect(names(steps)).toEqual(['Ambil Sampel', 'Dibatalkan']);
    expect(states(steps)).toEqual(['done', 'stopped']);
  });
});

describe('Catatan order yang dihitung sebagai progress', () => {
  it('perubahan charge, hujan, dan tempat tidak menggeser jam langkah', () => {
    expect(isProgressEvent({ event_type: 'order.progress', from_status: 'ASSIGNED', to_status: 'GOING_TO_PICKUP' })).toBe(true);
    expect(isProgressEvent({ event_type: 'order.created', from_status: null, to_status: 'ASSIGNED' })).toBe(true);
    expect(isProgressEvent({ event_type: 'order.cancelled', from_status: 'ASSIGNED', to_status: 'CANCELLED' })).toBe(true);
    expect(isProgressEvent({ event_type: 'order.rain_manual', from_status: 'PICKED_UP', to_status: 'PICKED_UP' })).toBe(false);
    expect(isProgressEvent({ event_type: 'order.pickup_added', from_status: 'GOING_TO_CUSTOMER', to_status: 'PICKED_UP' })).toBe(false);
  });
});
