import type { Tone } from '../ui/components.js';
import type { IconName } from '../ui/icons.js';

export const STATUS_LABEL: Record<string, string> = {
  WAITING_ADMIN: 'Menunggu admin', WAITING_DRIVER: 'Menunggu driver', ACCEPTED: 'Diterima', ASSIGNED: 'Order diterima', GOING_TO_PICKUP: 'Menuju pickup', ARRIVED_PICKUP: 'Tiba di pickup',
  PICKED_UP: 'Pesanan diambil', GOING_TO_CUSTOMER: 'Menuju customer', ARRIVED_CUSTOMER: 'Tiba di customer', COMPLETED: 'Selesai', CANCELLED: 'Dibatalkan', FAILED: 'Gagal',
};
export const STATUS_TONE: Record<string, Tone> = { COMPLETED: 'success', CANCELLED: 'danger', FAILED: 'danger', ASSIGNED: 'info', ACCEPTED: 'info' };
export const STATUS_ICON: Record<string, IconName> = { COMPLETED: 'check', CANCELLED: 'cross', FAILED: 'cross', ASSIGNED: 'package', GOING_TO_PICKUP: 'route', ARRIVED_PICKUP: 'pin', PICKED_UP: 'package', GOING_TO_CUSTOMER: 'route', ARRIVED_CUSTOMER: 'pin' };
export const statusTone = (status: string): Tone => STATUS_TONE[status] ?? 'brand';

/** Driver progress buttons name the action, not the resulting state (DESIGN_SYSTEM.md §9.4). */
export const NEXT_ACTION_LABEL: Record<string, string> = {
  GOING_TO_PICKUP: 'Mulai menuju pickup', ARRIVED_PICKUP: 'Tiba di pickup', PICKED_UP: 'Pesanan sudah diambil', GOING_TO_CUSTOMER: 'Menuju customer', ARRIVED_CUSTOMER: 'Tiba di customer', COMPLETED: 'Selesaikan pesanan',
};
export const STEPS = ['ASSIGNED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'] as const;

export const PAYMENT_LABEL: Record<string, string> = { CASH_COD: 'Tunai (COD)', BANK_TRANSFER: 'Transfer', QRIS: 'QRIS' };
export const PAYMENT_STATUS_LABEL: Record<string, string> = { PENDING: 'Belum dibayar', INSTRUCTION_SENT: 'Instruksi terkirim', SUBMITTED: 'Menunggu verifikasi', VERIFIED: 'Terverifikasi', FAILED: 'Gagal', REFUNDED: 'Dikembalikan' };

/** Same family grouping as the order form's PICKUP_LABEL (driver-order-form.ts) — reused here so the driver's own progress screen names the pickup step after what's actually being picked up. */
export type Family = 'MARKETPLACE' | 'DELIVERY' | 'RIDE';
const PICKUP_WORD: Record<Family, string> = { RIDE: 'Jemput', MARKETPLACE: 'Beli', DELIVERY: 'Ambil' };

export function statusLabel(status: string, family?: Family | null): string {
  if (family && status === 'GOING_TO_PICKUP') return 'Menuju Alamat ' + PICKUP_WORD[family];
  if (family && status === 'ARRIVED_PICKUP') return 'Tiba di Alamat ' + PICKUP_WORD[family];
  return STATUS_LABEL[status] ?? status;
}

export function nextActionLabel(next: string, family?: Family | null): string {
  if (family && next === 'GOING_TO_PICKUP') return 'Mulai menuju Alamat ' + PICKUP_WORD[family];
  if (family && next === 'ARRIVED_PICKUP') return 'Tiba di Alamat ' + PICKUP_WORD[family];
  return NEXT_ACTION_LABEL[next] ?? next;
}
