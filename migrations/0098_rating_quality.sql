ALTER TABLE "drivers" ADD COLUMN "quality_score" numeric(5, 1);--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "quality_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ratings" ADD COLUMN "reason_code" text;--> statement-breakpoint
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_reason_valid" CHECK ("ratings"."reason_code" is null or "ratings"."reason_code" in ('DRIVER_LAMBAT', 'DRIVER_KASAR', 'DRIVER_LAINNYA', 'MERCHANT_LAMA', 'CUACA', 'ALAMAT_SALAH', 'ONGKIR'));