-- Atas nama rekening perusahaan (Cak Ed, 20 Des 2026): admin mencocokkan nama penerima di bukti transfer pelanggan dengan rekening Klaim TF.
ALTER TABLE "company_accounts" ADD COLUMN IF NOT EXISTS "account_holder" text;
