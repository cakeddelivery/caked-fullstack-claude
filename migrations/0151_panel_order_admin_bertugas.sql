-- Panel Order (Cak Ed, 30 Des 2026): pilihan penunjukan per order + admin OPS bertugas dari absensi, dicatat di balik layar.
ALTER TABLE "orders" ADD COLUMN "assignment_mode" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "converted_by_admin_id" uuid REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "duty_attendance_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_assignment_mode_valid" CHECK ("orders"."assignment_mode" is null or "orders"."assignment_mode" in ('MANUAL', 'AUCTION_GACOR'));--> statement-breakpoint
CREATE INDEX "orders_converted_by_admin_index" ON "orders" ("converted_by_admin_id", "created_at") WHERE "converted_by_admin_id" is not null;
