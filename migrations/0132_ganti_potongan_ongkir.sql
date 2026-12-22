-- Ganti potongan ongkir (Cak Ed, 22 Des 2026): voucher, hadiah game dan Gratis Ongkir memotong uang yang diterima driver dari pelanggan,
-- jadi potongannya ditambahkan ke saldo driver saat order selesai dan tercatat sebagai beban promosi perusahaan.
ALTER TABLE "driver_balance_entries" DROP CONSTRAINT "driver_balance_type_valid";--> statement-breakpoint
ALTER TABLE "driver_balance_entries" ADD CONSTRAINT "driver_balance_type_valid" CHECK ("driver_balance_entries"."entry_type" in ('ORDER_COMMISSION', 'DAILY_DUES', 'DAILY_PENALTY', 'DAILY_BPJSTK', 'DAILY_REWARD', 'WEEKLY_ABSENCE_PENALTY', 'DEPOSIT', 'ADJUSTMENT', 'BALANCE_REFUND', 'COLLECTOR_FEE', 'MONTHLY_REWARD', 'PROMO_REIMBURSEMENT'));--> statement-breakpoint
-- Satu komisi dan satu ganti potongan per driver per order. Koreksi (ADJUSTMENT) boleh berulang: sebelumnya koreksi kedua pada order yang sama gagal.
DROP INDEX "driver_balance_one_commission_per_order";--> statement-breakpoint
CREATE UNIQUE INDEX "driver_balance_one_commission_per_order" ON "driver_balance_entries" USING btree ("order_id","entry_type","driver_id") WHERE "driver_balance_entries"."order_id" is not null and "driver_balance_entries"."entry_type" in ('ORDER_COMMISSION', 'PROMO_REIMBURSEMENT');
