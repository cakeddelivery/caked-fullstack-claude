-- Komplain di laporan shift menyebut order dan targetnya (Cak Ed, 23 Des 2026). Komplain lama tetap kosong di tiga kolom ini.
ALTER TABLE "staff_shift_complaints" ADD COLUMN "order_id" uuid REFERENCES "orders"("id");
--> statement-breakpoint
ALTER TABLE "staff_shift_complaints" ADD COLUMN "target" text;
--> statement-breakpoint
ALTER TABLE "staff_shift_complaints" ADD COLUMN "admin_id" uuid REFERENCES "users"("id");
--> statement-breakpoint
ALTER TABLE "staff_shift_complaints" ADD CONSTRAINT "staff_shift_complaints_target_valid" CHECK ("target" is null or "target" in ('DRIVER', 'ADMIN', 'SYSTEM'));
