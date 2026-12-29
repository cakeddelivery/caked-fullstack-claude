-- Hak khusus driver order Mitra (Cak Ed, 29 Des 2026): reward minimal dan bebas denda target, diatur per mitra di Master Mitra > Pengaturan.
ALTER TABLE "partners" ADD COLUMN "reward_percent" numeric(5,2);--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "reward_min_orders" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "penalty_free" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "partners" ADD CONSTRAINT "partners_reward_valid" CHECK (("partners"."reward_percent" is null or ("partners"."reward_percent" > 0 and "partners"."reward_percent" <= 100)) and "partners"."reward_min_orders" >= 1);--> statement-breakpoint
UPDATE "partners" SET "reward_percent" = 5, "penalty_free" = true WHERE "code" IN ('RSINU', 'RSIM') AND "deleted_at" IS NULL;--> statement-breakpoint
-- Aturan berlaku mulai hari migrasi dijalankan (WIB); hari sebelumnya tidak dihitung ulang.
INSERT INTO "app_settings" ("key", "value") VALUES ('mitra_reward_start_date', to_jsonb(to_char(now() AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD'))) ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
-- Tiga level reward harian (rumus Cak Ed, 29 Des 2026): 10 order/Rp150.000 = 5%, 15/Rp200.000 = 7%, 20/Rp300.000 = 10%.
-- Hanya pada database yang sudah punya level (staging, production); database baru tetap memakai bawaan aplikasi.
UPDATE "driver_reward_levels" SET "status" = 'INACTIVE', "updated_at" = now() WHERE "name" NOT IN ('Level 1', 'Level 2', 'Level 3');--> statement-breakpoint
UPDATE "driver_reward_levels" AS l SET "min_orders" = v."orders", "min_delivery_total" = v."omset", "reward_percent" = v."percent", "status" = 'ACTIVE', "deleted_at" = NULL, "updated_at" = now()
FROM (VALUES ('Level 1', 10, 150000, 5), ('Level 2', 15, 200000, 7), ('Level 3', 20, 300000, 10)) AS v("name", "orders", "omset", "percent") WHERE l."name" = v."name";--> statement-breakpoint
INSERT INTO "driver_reward_levels" ("name", "min_orders", "min_delivery_total", "reward_percent", "status")
SELECT v."name", v."orders", v."omset", v."percent", 'ACTIVE' FROM (VALUES ('Level 1', 10, 150000, 5), ('Level 2', 15, 200000, 7), ('Level 3', 20, 300000, 10)) AS v("name", "orders", "omset", "percent")
WHERE EXISTS (SELECT 1 FROM "driver_reward_levels") AND NOT EXISTS (SELECT 1 FROM "driver_reward_levels" l WHERE l."name" = v."name");
