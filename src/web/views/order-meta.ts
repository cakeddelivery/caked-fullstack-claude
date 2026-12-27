import type { Tone } from '../ui/components.js';
import type { IconName } from '../ui/icons.js';

export const STATUS_LABEL: Record<string, string> = {
  WAITING_ADMIN: 'Menunggu Admin', WAITING_DRIVER: 'Menunggu Driver', ACCEPTED: 'Diterima', ASSIGNED: 'Order Diterima', GOING_TO_PICKUP: 'Menuju Pickup', ARRIVED_PICKUP: 'Tiba Di Pickup',
  PICKED_UP: 'Pesanan Diambil', GOING_TO_CUSTOMER: 'Menuju Pelanggan', ARRIVED_CUSTOMER: 'Tiba Di Pelanggan', COMPLETED: 'Selesai', CANCELLED: 'Dibatalkan', FAILED: 'Gagal',
};
export const STATUS_TONE: Record<string, Tone> = { COMPLETED: 'success', CANCELLED: 'danger', FAILED: 'danger', ASSIGNED: 'info', ACCEPTED: 'info' };
export const STATUS_ICON: Record<string, IconName> = { COMPLETED: 'check', CANCELLED: 'cross', FAILED: 'cross', ASSIGNED: 'package', GOING_TO_PICKUP: 'route', ARRIVED_PICKUP: 'pin', PICKED_UP: 'package', GOING_TO_CUSTOMER: 'route', ARRIVED_CUSTOMER: 'pin' };
export const statusTone = (status: string): Tone => STATUS_TONE[status] ?? 'brand';

/** Driver progress buttons name the action, not the resulting state (DESIGN_SYSTEM.md §9.4). */
export const NEXT_ACTION_LABEL: Record<string, string> = {
  GOING_TO_PICKUP: 'Mulai Menuju Pickup', ARRIVED_PICKUP: 'Tiba Di Pickup', PICKED_UP: 'Pesanan Sudah Diambil', GOING_TO_CUSTOMER: 'Menuju Pelanggan', ARRIVED_CUSTOMER: 'Tiba Di Pelanggan', COMPLETED: 'Selesaikan Pesanan',
};
export const STEPS = ['ASSIGNED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'] as const;
/** Bike and Car (Owner, 6 Okt 2026): no Pesanan diambil and no customer arrival step. */
export const RIDE_STEPS = ['ASSIGNED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'GOING_TO_CUSTOMER', 'COMPLETED'] as const;
/** Ed-Random (Cak Ed, 9 Des 2026): the help is done at one place, so Mulai Mengerjakan (PICKED_UP) replaces the trip to a customer. */
export const TASK_STEPS = ['ASSIGNED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'COMPLETED'] as const;
/** What the customer reads for an Ed-Random order (Cak Ed, 13 Des 2026): the driver's steps in the customer's words. */
export const RANDOM_CUSTOMER_LABEL: Record<string, string> = {
  WAITING_ADMIN: 'Mencari Driver', ASSIGNED: 'Order Diterima', ACCEPTED: 'Order Diterima', GOING_TO_PICKUP: 'Driver Menuju Lokasi', ARRIVED_PICKUP: 'Driver Tiba Di Lokasi', PICKED_UP: 'Sedang Dikerjakan', COMPLETED: 'Selesai', CANCELLED: 'Dibatalkan', FAILED: 'Gagal',
};
export const stepsOfFamily = (family?: Family | null): readonly string[] => (family === 'RIDE' ? RIDE_STEPS : family === 'TASK' ? TASK_STEPS : STEPS);

export const PAYMENT_LABEL: Record<string, string> = { CASH_COD: 'Tunai (COD)', BANK_TRANSFER: 'Transfer', QRIS: 'QRIS' };
export const PAYMENT_STATUS_LABEL: Record<string, string> = { PENDING: 'Belum Dibayar', INSTRUCTION_SENT: 'Instruksi Terkirim', SUBMITTED: 'Menunggu Verifikasi', VERIFIED: 'Terverifikasi', FAILED: 'Gagal', REFUNDED: 'Dikembalikan' };

/** Same family grouping as the order form's PICKUP_LABEL (driver-order-form.ts) — reused here so the driver's own progress screen names the pickup step after what's actually being picked up. */
/** Satuan groups (Master Data > Satuan): each service has its own list of satuan. */
export const UNIT_GROUP: Record<string, string> = { ED_FOOD: 'FOOD', ED_SHOP: 'SHOP', ED_SEND: 'DELIVERY', ED_BIKE: 'BIKE', ED_CAR: 'CAR' };
export type Family = 'MARKETPLACE' | 'DELIVERY' | 'RIDE' | 'TASK';
const PICKUP_WORD: Record<Family, string> = { RIDE: 'Jemput', MARKETPLACE: 'Beli', DELIVERY: 'Ambil', TASK: 'Lokasi Bantuan' };

/** One word per service for the pickup place (Owner, 6 Okt 2026): the progress, the buttons, and the popup name it the same way. */
export function progressWord(serviceCode?: string | null, family?: Family | null): string {
  if (serviceCode === 'ED_FOOD') return 'Outlet';
  if (serviceCode === 'ED_SHOP') return 'Toko';
  if (serviceCode === 'ED_SEND') return 'Ambil';
  if (serviceCode === 'ED_BIKE' || serviceCode === 'ED_CAR') return 'Jemput';
  if (serviceCode === 'ED_RANDOM') return 'Lokasi Bantuan';
  if (serviceCode === 'ED_CASH') return 'Pelanggan';
  return family ? PICKUP_WORD[family] : 'Jemput';
}

export function familyOf(serviceCode?: string | null): Family | null {
  if (serviceCode === 'ED_FOOD' || serviceCode === 'ED_SHOP') return 'MARKETPLACE';
  if (serviceCode === 'ED_SEND') return 'DELIVERY';
  if (serviceCode === 'ED_BIKE' || serviceCode === 'ED_CAR') return 'RIDE';
  return serviceCode === 'ED_RANDOM' || serviceCode === 'ED_CASH' ? 'TASK' : null;
}

/** The general name of a step for the horizontal progress: two or three short words, never an outlet name (Cak Ed, 22 Des 2026). */
export function shortStatusLabel(status: string, serviceCode?: string | null, family: Family | null = familyOf(serviceCode)): string {
  const pickup = family === 'RIDE' ? 'Jemputan' : family === 'TASK' ? 'Lokasi' : family === 'DELIVERY' ? 'Pengirim' : serviceCode === 'ED_SHOP' ? 'Toko' : 'Outlet';
  const target = family === 'RIDE' ? 'Tujuan' : family === 'DELIVERY' ? 'Penerima' : 'Pelanggan';
  switch (status) {
    case 'WAITING_ADMIN': case 'WAITING_DRIVER': return 'Mencari Driver';
    case 'GOING_TO_PICKUP': return 'Menuju ' + pickup;
    case 'ARRIVED_PICKUP': return 'Tiba Di ' + pickup;
    case 'PICKED_UP': return serviceCode === 'ED_CASH' ? 'Serah Uang' : family === 'TASK' ? 'Dikerjakan' : family === 'DELIVERY' ? 'Barang Diambil' : 'Pesanan Diambil';
    case 'GOING_TO_CUSTOMER': return 'Menuju ' + target;
    case 'ARRIVED_CUSTOMER': return 'Tiba Di ' + target;
    default: return STATUS_LABEL[status] ?? status;
  }
}

/** What a pickup stop is called per service: Food has outlets, Shop has toko, the rest just tempat. */
export function stopWord(serviceCode?: string | null): string {
  if (serviceCode === 'ED_FOOD') return 'Outlet';
  if (serviceCode === 'ED_SHOP') return 'Toko';
  return 'Tempat';
}

export function statusLabel(status: string, family?: Family | null, serviceCode?: string | null): string {
  if (serviceCode === 'ED_CASH' && status === 'PICKED_UP') return 'Serah Terima Uang';
  if (serviceCode === 'ED_CASH' && status === 'GOING_TO_PICKUP') return 'Menuju Alamat Pelanggan';
  if (serviceCode === 'ED_CASH' && status === 'ARRIVED_PICKUP') return 'Tiba Di Alamat Pelanggan';
  if (family === 'TASK' && status === 'PICKED_UP') return 'Mulai Mengerjakan';
  if (family === 'RIDE' && status === 'GOING_TO_CUSTOMER') return 'Menuju Alamat Tujuan';
  if (family === 'DELIVERY' && (status === 'PICKED_UP' || status === 'GOING_TO_CUSTOMER' || status === 'ARRIVED_CUSTOMER')) return shortStatusLabel(status, serviceCode, family);
  if (family && status === 'GOING_TO_PICKUP') return 'Menuju Alamat ' + progressWord(serviceCode, family);
  if (family && status === 'ARRIVED_PICKUP') return 'Tiba Di Alamat ' + progressWord(serviceCode, family);
  return STATUS_LABEL[status] ?? status;
}

export function nextActionLabel(next: string, family?: Family | null, serviceCode?: string | null): string {
  if (family === 'TASK' && next === 'PICKED_UP') return 'Mulai Mengerjakan';
  if (family === 'TASK' && next === 'COMPLETED') return 'Selesai';
  if (family === 'RIDE' && next === 'GOING_TO_CUSTOMER') return 'Menuju Alamat Tujuan';
  if (family === 'RIDE' && next === 'COMPLETED') return 'Selesai';
  if (family === 'DELIVERY' && (next === 'GOING_TO_CUSTOMER' || next === 'ARRIVED_CUSTOMER')) return shortStatusLabel(next, serviceCode, family);
  if (family && next === 'GOING_TO_PICKUP') return 'Mulai Menuju Alamat ' + progressWord(serviceCode, family);
  if (family && next === 'ARRIVED_PICKUP') return 'Tiba Di Alamat ' + progressWord(serviceCode, family);
  return NEXT_ACTION_LABEL[next] ?? next;
}

/** Tambah tempat is open from Order diterima until the driver reaches the customer (Owner, 2 Nov 2026). Bike and Car have no extra places. */
export function canAddPlace(order: { status: string; service_code?: string | null; service_family?: string | null }): boolean {
  const mixable = order.service_family === 'MARKETPLACE' || order.service_code === 'ED_SEND';
  return mixable && !['ARRIVED_CUSTOMER', 'COMPLETED', 'CANCELLED', 'FAILED', 'WAITING_ADMIN', 'WAITING_DRIVER'].includes(order.status);
}
