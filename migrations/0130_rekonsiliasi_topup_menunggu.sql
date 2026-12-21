-- Pencocokan rekening (audit alokasi dana titipan, Cak Ed 21 Des 2026): bagian selisih yang dijelaskan oleh top-up driver yang sudah masuk bank
-- tetapi belum diverifikasi. Selisih yang belum dijelaskan wajib diberi catatan.
ALTER TABLE "account_reconciliations" ADD COLUMN "pending_topup_amount" integer DEFAULT 0 NOT NULL;
