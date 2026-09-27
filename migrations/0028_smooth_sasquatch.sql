ALTER TABLE "merchant_branches" ADD COLUMN "region_name" text;--> statement-breakpoint
ALTER TABLE "merchant_branches" ADD COLUMN "tariff_type" text;--> statement-breakpoint
ALTER TABLE "merchant_branches" ADD CONSTRAINT "merchant_branches_tariff_valid" CHECK ("merchant_branches"."tariff_type" is null or "merchant_branches"."tariff_type" in ('LAMKOT', 'NO_LAMKOT'));