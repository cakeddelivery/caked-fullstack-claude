-- Top-up lewat QRIS BRI (Cak Ed, 27 Des 2026): saldo driver bertambah saat diverifikasi, tetapi uangnya baru masuk rekening belakangan.
-- channel NULL = top-up lama (dianggap sudah masuk). Pencocokan rekening menyimpan berapa yang belum cair saat dicocokkan.
ALTER TABLE "driver_deposits" ADD COLUMN "channel" text;
--> statement-breakpoint
ALTER TABLE "driver_deposits" ADD COLUMN "settled_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "driver_deposits" ADD COLUMN "settled_by" uuid REFERENCES "users"("id");
--> statement-breakpoint
ALTER TABLE "driver_deposits" ADD CONSTRAINT "driver_deposits_channel_valid" CHECK ("channel" is null or "channel" in ('QRIS', 'TRANSFER'));
--> statement-breakpoint
CREATE INDEX "driver_deposits_qris_unsettled_index" ON "driver_deposits" ("reviewed_at") WHERE "channel" = 'QRIS' and "settled_at" is null;
--> statement-breakpoint
ALTER TABLE "account_reconciliations" ADD COLUMN "qris_unsettled_amount" integer DEFAULT 0 NOT NULL;
