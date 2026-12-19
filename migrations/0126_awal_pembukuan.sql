-- Rilis resmi 1 Jan 2027: tanggal saldo awal rekening dapat diatur (jurnal Modal bertanggal ini, bukan tanggal rekening dibuat).
ALTER TABLE "company_accounts" ADD COLUMN IF NOT EXISTS "opening_date" text;
