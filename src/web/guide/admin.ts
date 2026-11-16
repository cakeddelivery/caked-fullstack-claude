import { adminFinanceChapters } from './admin-finance.js';
import { adminOpsChapters } from './admin-ops.js';
import { adminOwnerChapters } from './admin-owner.js';
import type { Guide } from './types.js';

/** Panduan Portal Admin (Cak Ed, 16 Nov 2026): satu panduan untuk Admin Operasional, HRD, Admin Finance, dan Owner.
 * Bab punya `permission`; layar hanya menampilkan bab yang boleh dibuka akun itu (lihat admin-view.ts).
 * Saat layar Admin berubah, ubah bab dan tanggal `checked`-nya. */
export const adminGuide: Guide = {
  role: 'admin',
  title: 'Panduan Dan FAQ',
  intro: 'Cara memakai Portal Admin Cak Ed langkah demi langkah: order, driver, pelanggan, merchant, mitra rumah sakit, keuangan, laporan, akuntansi, dan gaji. Ketuk bab, atau cari kata kunci. Contoh bergambar bisa diputar ulang. Hanya bab untuk menu yang bisa Anda buka yang tampil.',
  chapters: [...adminOpsChapters, ...adminFinanceChapters, ...adminOwnerChapters],
};
