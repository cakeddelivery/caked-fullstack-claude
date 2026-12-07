-- Validasi Barang Ed Send (Cak Ed, 1 Des 2026): each tier may also charge a percentage of the ongkir; the Rp amount of the tier becomes the charge's starting amount.
ALTER TABLE "item_size_tiers" ADD COLUMN "ratio_percent" numeric(5, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "item_size_tiers" ADD CONSTRAINT "item_size_tiers_ratio_valid" CHECK ("item_size_tiers"."ratio_percent" between 0 and 100);--> statement-breakpoint
ALTER TABLE "order_item_checks" ADD COLUMN "ratio_percent" numeric(5, 2) DEFAULT '0' NOT NULL;
