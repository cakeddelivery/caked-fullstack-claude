-- Izin verifikasi pendaftaran staf didaftarkan langsung di database (staging tidak menjalankan seed): Owner dan HRD.
INSERT INTO "permissions" ("code", "resource", "action", "scope") VALUES ('staff.applications.review', 'staff.applications', 'review', 'GLOBAL') ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p WHERE r."code" IN ('OWNER', 'HRD') AND p."code" = 'staff.applications.review' ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Pendaftaran awal tanpa kata sandi; ada Nama Panggilan. Kata sandi awal dibuat saat disetujui.
ALTER TABLE "staff_applications" ALTER COLUMN "password_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_applications" ADD COLUMN "nickname" text;
