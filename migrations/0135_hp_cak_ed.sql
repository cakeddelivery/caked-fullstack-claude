-- HP Cak Ed (Cak Ed, 23 Des 2026): admin yang bertugas memverifikasi top-up dan mengirim laporan shift dari satu HP bersama.
-- Peran dan izinnya didaftarkan langsung di sini karena staging tidak menjalankan seed. Akunnya dibuat Owner dari portal.
INSERT INTO "roles" ("code", "name") VALUES ('DUTY_PHONE', 'HP Cak Ed') ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "permissions" ("code", "resource", "action", "scope") VALUES ('staff.duty.operate', 'staff.duty', 'operate', 'GLOBAL') ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p WHERE r."code" IN ('OWNER', 'DUTY_PHONE') AND p."code" = 'staff.duty.operate' ON CONFLICT DO NOTHING;--> statement-breakpoint
CREATE TABLE "staff_duty_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"phone_user_id" uuid NOT NULL REFERENCES "users"("id"),
	"session_id" uuid NOT NULL,
	"staff_user_id" uuid NOT NULL REFERENCES "users"("id"),
	"business_date" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);--> statement-breakpoint
CREATE UNIQUE INDEX "staff_duty_sessions_one_open" ON "staff_duty_sessions" ("session_id") WHERE "ended_at" is null;--> statement-breakpoint
CREATE INDEX "staff_duty_sessions_staff_date_index" ON "staff_duty_sessions" ("staff_user_id", "business_date");--> statement-breakpoint
ALTER TABLE "driver_deposits" ADD COLUMN "reviewed_via_user_id" uuid REFERENCES "users"("id");
