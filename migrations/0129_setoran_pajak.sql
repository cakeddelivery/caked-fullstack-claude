-- Setoran Pajak (Cak Ed, 21 Des 2026): setoran PPh Final dicatat dengan Masa Pajak (YYYY-MM) dan NTPN, supaya Laporan > Pajak
-- bisa menunjukkan bulan mana yang lunas, kurang, atau telat. Kolom kosong untuk pengeluaran lain dan setoran lama.
ALTER TABLE "operating_expenses" ADD COLUMN "tax_period" text;
ALTER TABLE "operating_expenses" ADD COLUMN "tax_ntpn" text;
