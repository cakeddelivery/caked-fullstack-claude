ALTER TABLE "order_offers" DROP CONSTRAINT "order_offers_tier_valid";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "requested_driver_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "requested_gender" text;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_requested_driver_id_drivers_id_fk" FOREIGN KEY ("requested_driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_offers" ADD CONSTRAINT "order_offers_tier_valid" CHECK ("order_offers"."tier" in ('GACOR', 'STAY', 'RATING', 'REQUEST'));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_requested_gender_valid" CHECK ("orders"."requested_gender" is null or "orders"."requested_gender" in ('L', 'P'));