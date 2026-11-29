-- Satuan "Hewan" untuk Ed Send (Cak Ed, 29 Nov 2026): driver memilih jenis hewan peliharaan di popup Pesanan Diambil.
INSERT INTO "service_units" ("service_family", "name", "name_normalized", "sort_order", "status", "created_at", "updated_at")
SELECT 'DELIVERY', 'Hewan', 'hewan', COALESCE((SELECT MAX("sort_order") FROM "service_units" WHERE "service_family" = 'DELIVERY' AND "deleted_at" IS NULL), 0) + 1, 'ACTIVE', now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "service_units" WHERE "service_family" = 'DELIVERY' AND "name_normalized" = 'hewan' AND "deleted_at" IS NULL);
