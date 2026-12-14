-- Ed-Random: baris layanan, komisi, dan Fee Khusus dibuat lewat migrasi (idempoten), supaya ada di setiap lingkungan
-- tanpa menunggu skrip seed. Tanpa baris ED_RANDOM, perkiraan biaya menjawab "Layanan tidak dikenal".
INSERT INTO "service_types" ("code", "name", "service_family", "fare_ratio", "minimum_fare", "same_direction_surcharge", "status", "sort_order")
VALUES ('ED_RANDOM', 'Ed-Random', 'TASK', 1, 7000, 0, 'ACTIVE', 6)
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "commission_rules" ("service_type_id", "percent", "status")
SELECT s."id", 15, 'ACTIVE' FROM "service_types" s
WHERE s."code" = 'ED_RANDOM' AND NOT EXISTS (SELECT 1 FROM "commission_rules" c WHERE c."service_type_id" = s."id" AND c."status" = 'ACTIVE');--> statement-breakpoint
INSERT INTO "additional_charges" ("code", "name", "calculation", "minimum_amount", "fixed_amount", "status")
VALUES ('SPECIAL_FEE', 'Fee Khusus (Ed-Random)', 'FIXED', 0, 10000, 'ACTIVE')
ON CONFLICT ("code") DO NOTHING;
