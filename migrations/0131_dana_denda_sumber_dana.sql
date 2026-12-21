-- Dana Denda dan Santunan Driver (Cak Ed, 21 Des 2026): tiap Pengeluaran punya Sumber Dana. UMUM = uang bebas perusahaan (semua data lama),
-- DANA_DENDA = uang denda yang diikat untuk Santunan Driver dan ditampilkan di Peta Uang.
ALTER TABLE "operating_expenses" ADD COLUMN "fund_source" text DEFAULT 'UMUM' NOT NULL;
ALTER TABLE "operating_expenses" ADD CONSTRAINT "operating_expenses_fund_source_valid" CHECK ("operating_expenses"."fund_source" in ('UMUM', 'DANA_DENDA'));
