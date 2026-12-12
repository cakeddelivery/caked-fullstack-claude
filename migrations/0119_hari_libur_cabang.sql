-- Hari libur rutin cabang Merchant (Cak Ed, 12 Des 2026): 0=Minggu..6=Sabtu (WIB); kosong = buka tiap hari.
ALTER TABLE "merchant_branches" ADD COLUMN "closed_days" integer[] DEFAULT '{}'::integer[] NOT NULL;
ALTER TABLE "merchant_branches" ADD CONSTRAINT "merchant_branches_closed_days_valid" CHECK ("merchant_branches"."closed_days" <@ array[0,1,2,3,4,5,6]);
