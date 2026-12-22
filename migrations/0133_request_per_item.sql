-- Satu produk dengan beberapa request berbeda (Cak Ed, 22 Des 2026): nama produk, pilihan dan catatan disimpan terpisah
-- supaya portal Merchant menampilkan tiap request dengan jumlahnya sendiri. Order lama tetap memakai name_snapshot.
ALTER TABLE "order_items" ADD COLUMN "product_name" text;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "requests" jsonb;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "note" text;
