import type { ChatField } from './read.js';

/** Nama kolom di daftar "Perlu Dicek", sama untuk Order Manual dan Order Baru driver. */
export const CHAT_FIELD_LABELS: Readonly<Record<ChatField, string>> = {
  service: 'Layanan', customer_name: 'Nama Pelanggan', customer_phone: 'WhatsApp Pelanggan', recipient_name: 'Nama Penerima', recipient_phone: 'WhatsApp Penerima',
  outlet: 'Nama Tempat', pickup: 'Alamat Pembelian Atau Jemput', pickup_region: 'Region Asal', destination: 'Alamat Tujuan', destination_region: 'Region Tujuan',
  items: 'Pesanan', payment: 'Pembayaran', payer: 'Pembayar Ongkir', passengers: 'Jumlah Penumpang', schedule: 'Jadwal', purchase: 'Nominal Belanja',
};
