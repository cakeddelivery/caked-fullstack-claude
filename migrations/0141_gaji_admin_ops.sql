-- Aturan gaji Admin OPS (Cak Ed, 23 Des 2026): potongan telat, lembur, dan insentif order disimpan di slip. Slip lama bernilai 0.
ALTER TABLE "payroll_slips" ADD COLUMN "late_deduction" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD COLUMN "overtime_amount" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD COLUMN "order_incentive_amount" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD COLUMN "day_details" jsonb DEFAULT '[]'::jsonb NOT NULL;
