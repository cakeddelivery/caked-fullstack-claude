-- Daftar jenis hewan Send bisa diatur admin (Cak Ed, 1 Des 2026): keluarga satuan baru HEWAN, diisi enam hewan awal.
ALTER TABLE "service_units" DROP CONSTRAINT "service_units_family_valid";--> statement-breakpoint
ALTER TABLE "service_units" ADD CONSTRAINT "service_units_family_valid" CHECK ("service_units"."service_family" in ('FOOD', 'SHOP', 'DELIVERY', 'BIKE', 'CAR', 'HEWAN'));--> statement-breakpoint
INSERT INTO "service_units" ("service_family", "name", "name_normalized", "sort_order", "status", "created_at", "updated_at")
SELECT 'HEWAN', v.name, lower(v.name), v.ord, 'ACTIVE', now(), now()
FROM (VALUES ('Ayam', 1), ('Kucing', 2), ('Kelinci', 3), ('Kura-kura', 4), ('Ular', 5), ('Bunglon', 6)) AS v(name, ord)
WHERE NOT EXISTS (SELECT 1 FROM "service_units" u WHERE u."service_family" = 'HEWAN' AND u."name_normalized" = lower(v.name) AND u."deleted_at" IS NULL);
