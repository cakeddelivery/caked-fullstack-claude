CREATE TABLE "item_size_tiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"min_value" numeric(8, 2) NOT NULL,
	"max_value" numeric(8, 2) NOT NULL,
	"amount" integer NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "item_size_tiers_kind_valid" CHECK ("item_size_tiers"."kind" in ('DIMENSION', 'WEIGHT')),
	CONSTRAINT "item_size_tiers_status_valid" CHECK ("item_size_tiers"."status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "item_size_tiers_range_valid" CHECK ("item_size_tiers"."min_value" >= 0 and "item_size_tiers"."max_value" > "item_size_tiers"."min_value" and "item_size_tiers"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "order_item_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"photo_asset_id" uuid NOT NULL,
	"size_class" text NOT NULL,
	"length_cm" numeric(6, 1) NOT NULL,
	"width_cm" numeric(6, 1) NOT NULL,
	"height_cm" numeric(6, 1) NOT NULL,
	"weight_kg" numeric(6, 1) NOT NULL,
	"volumetric_kg" numeric(8, 2) NOT NULL,
	"dimension_charge" integer NOT NULL,
	"weight_charge" integer NOT NULL,
	"charge_amount" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_item_checks_size_valid" CHECK ("order_item_checks"."size_class" in ('KECIL', 'SEDANG', 'BESAR'))
);
--> statement-breakpoint
ALTER TABLE "order_item_checks" ADD CONSTRAINT "order_item_checks_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_item_checks" ADD CONSTRAINT "order_item_checks_photo_asset_id_file_assets_id_fk" FOREIGN KEY ("photo_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "item_size_tiers_kind_index" ON "item_size_tiers" USING btree ("kind","status");--> statement-breakpoint
CREATE UNIQUE INDEX "order_item_checks_order_unique" ON "order_item_checks" USING btree ("order_id");