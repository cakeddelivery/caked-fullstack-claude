-- Klasifikasi outlet menurut layanan (Cak Ed, 7 Des 2026): outlet lama yang masih kosong klasifikasinya diisi dari order yang pernah memakainya,
-- selama semua order itu satu layanan (Ed Food = FOOD, Ed Shop = SHOP). Outlet yang dipakai dua layanan atau belum pernah dipakai tetap kosong.
UPDATE "outlets" o SET "service_family" = x."fam", "updated_at" = now()
FROM (
  SELECT (ord."pickup_snapshot"->>'outlet_id')::uuid AS oid,
         MIN(CASE ord."pricing_snapshot"->'service'->>'code' WHEN 'ED_FOOD' THEN 'FOOD' WHEN 'ED_SHOP' THEN 'SHOP' END) AS fam
  FROM "orders" ord
  WHERE ord."pickup_snapshot"->>'outlet_id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    AND ord."pricing_snapshot"->'service'->>'code' IN ('ED_FOOD', 'ED_SHOP')
  GROUP BY 1
  HAVING COUNT(DISTINCT ord."pricing_snapshot"->'service'->>'code') = 1
) x
WHERE o."id" = x.oid AND o."service_family" IS NULL AND x."fam" IS NOT NULL;
