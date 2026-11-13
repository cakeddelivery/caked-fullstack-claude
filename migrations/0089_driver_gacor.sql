ALTER TABLE "drivers" ADD COLUMN "gacor_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "gacor_dismissed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_offers" ADD COLUMN "tier" text DEFAULT 'STAY' NOT NULL;--> statement-breakpoint
ALTER TABLE "order_offers" ADD CONSTRAINT "order_offers_tier_valid" CHECK ("order_offers"."tier" in ('GACOR', 'STAY', 'RATING'));