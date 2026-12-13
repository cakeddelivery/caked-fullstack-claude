-- Layanan Ed-Random, bantuan harian (Cak Ed, 9 Des 2026): Fee Khusus (kode biaya SPECIAL_FEE, Rp10.000, diatur Admin),
-- daftar saran dan daftar kata larangan di Master Data (keluarga satuan RANDOM_SARAN dan RANDOM_LARANG).
ALTER TABLE "additional_charges" DROP CONSTRAINT "additional_charges_code_valid";--> statement-breakpoint
ALTER TABLE "additional_charges" ADD CONSTRAINT "additional_charges_code_valid" CHECK ("additional_charges"."code" in ('ORDER', 'EXTRA_STOP', 'WAITING', 'NIGHT', 'RAIN', 'OUT_OF_OPERATION', 'ROUND_TRIP', 'PARKING', 'SPECIAL_FEE'));--> statement-breakpoint
ALTER TABLE "service_units" DROP CONSTRAINT "service_units_family_valid";--> statement-breakpoint
ALTER TABLE "service_units" ADD CONSTRAINT "service_units_family_valid" CHECK ("service_units"."service_family" in ('FOOD', 'SHOP', 'DELIVERY', 'BIKE', 'CAR', 'HEWAN', 'RANDOM_SARAN', 'RANDOM_LARANG'));--> statement-breakpoint
INSERT INTO "service_units" ("service_family", "name", "name_normalized", "sort_order", "status", "created_at", "updated_at")
SELECT 'RANDOM_SARAN', v.name, lower(v.name), v.ord, 'ACTIVE', now(), now()
FROM (VALUES ('Pasang Tabung LPG', 1), ('Matikan Lampu Rumah', 2), ('Bangunin Orang Tidur', 3), ('Kasih Makan Kucing', 4)) AS v(name, ord)
WHERE NOT EXISTS (SELECT 1 FROM "service_units" u WHERE u."service_family" = 'RANDOM_SARAN' AND u."name_normalized" = lower(v.name) AND u."deleted_at" IS NULL);--> statement-breakpoint
INSERT INTO "service_units" ("service_family", "name", "name_normalized", "sort_order", "status", "created_at", "updated_at")
SELECT 'RANDOM_LARANG', v.name, lower(v.name), v.ord, 'ACTIVE', now(), now()
FROM (VALUES ('Narkoba', 1), ('Senjata', 2), ('Judi', 3), ('Bunuh', 4), ('Obat Terlarang', 5)) AS v(name, ord)
WHERE NOT EXISTS (SELECT 1 FROM "service_units" u WHERE u."service_family" = 'RANDOM_LARANG' AND u."name_normalized" = lower(v.name) AND u."deleted_at" IS NULL);
