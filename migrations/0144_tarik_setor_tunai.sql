-- Layanan Tarik/Setor Tunai (Cak Ed, 23 Des 2026): baris layanan, komisi, dan Biaya Admin flat Rp5.000 (diubah Admin di Master Data).
-- Nominal uang dan rekening disimpan di orders.cash_detail, tidak masuk total order.
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "cash_detail" jsonb;--> statement-breakpoint
ALTER TABLE "additional_charges" DROP CONSTRAINT "additional_charges_code_valid";--> statement-breakpoint
ALTER TABLE "additional_charges" ADD CONSTRAINT "additional_charges_code_valid" CHECK ("additional_charges"."code" in ('ORDER', 'EXTRA_STOP', 'WAITING', 'NIGHT', 'RAIN', 'OUT_OF_OPERATION', 'ROUND_TRIP', 'PARKING', 'SPECIAL_FEE', 'CASH_ADMIN'));--> statement-breakpoint
INSERT INTO "service_types" ("code", "name", "service_family", "fare_ratio", "minimum_fare", "same_direction_surcharge", "status", "sort_order")
VALUES ('ED_CASH', 'Tarik/Setor Tunai', 'TASK', 1, 7000, 0, 'ACTIVE', 7)
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "commission_rules" ("service_type_id", "percent", "status")
SELECT s."id", 15, 'ACTIVE' FROM "service_types" s
WHERE s."code" = 'ED_CASH' AND NOT EXISTS (SELECT 1 FROM "commission_rules" c WHERE c."service_type_id" = s."id" AND c."status" = 'ACTIVE');--> statement-breakpoint
INSERT INTO "additional_charges" ("code", "name", "calculation", "minimum_amount", "fixed_amount", "status")
VALUES ('CASH_ADMIN', 'Biaya Admin (Tarik/Setor Tunai)', 'FIXED', 0, 5000, 'ACTIVE')
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "driver_balance_entries" DROP CONSTRAINT "driver_balance_type_valid";--> statement-breakpoint
ALTER TABLE "driver_balance_entries" ADD CONSTRAINT "driver_balance_type_valid" CHECK ("entry_type" in ('ORDER_COMMISSION', 'DAILY_DUES', 'DAILY_PENALTY', 'DAILY_BPJSTK', 'DAILY_REWARD', 'WEEKLY_ABSENCE_PENALTY', 'DEPOSIT', 'ADJUSTMENT', 'BALANCE_REFUND', 'COLLECTOR_FEE', 'MONTHLY_REWARD', 'PROMO_REIMBURSEMENT', 'KASBON_PAYMENT', 'CASH_ADMIN_FEE'));--> statement-breakpoint
DROP INDEX "driver_balance_one_commission_per_order";--> statement-breakpoint
CREATE UNIQUE INDEX "driver_balance_one_commission_per_order" ON "driver_balance_entries" ("order_id","entry_type","driver_id") WHERE "order_id" is not null and "entry_type" in ('ORDER_COMMISSION', 'PROMO_REIMBURSEMENT', 'CASH_ADMIN_FEE');
