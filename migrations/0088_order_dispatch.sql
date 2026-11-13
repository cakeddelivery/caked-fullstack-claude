CREATE TABLE "order_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"driver_id" uuid NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"offered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"responded_at" timestamp with time zone,
	CONSTRAINT "order_offers_status_valid" CHECK ("order_offers"."status" in ('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED'))
);
--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "offer_miss_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "offer_miss_date" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "dispatch_state" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "dispatch_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_offers" ADD CONSTRAINT "order_offers_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_offers" ADD CONSTRAINT "order_offers_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_offers_one_pending_per_order" ON "order_offers" USING btree ("order_id") WHERE "order_offers"."status" = 'PENDING';--> statement-breakpoint
CREATE UNIQUE INDEX "order_offers_one_pending_per_driver" ON "order_offers" USING btree ("driver_id") WHERE "order_offers"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "order_offers_order_index" ON "order_offers" USING btree ("order_id","offered_at");