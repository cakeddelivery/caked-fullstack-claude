ALTER TABLE "item_size_tiers" DROP CONSTRAINT "item_size_tiers_kind_valid";--> statement-breakpoint
ALTER TABLE "item_size_tiers" ADD CONSTRAINT "item_size_tiers_kind_valid" CHECK ("item_size_tiers"."kind" in ('DIMENSION', 'WEIGHT', 'SIDE'));
