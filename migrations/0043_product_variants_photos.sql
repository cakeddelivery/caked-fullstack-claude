CREATE TABLE "merchant_product_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_product_id" uuid NOT NULL,
	"photo_asset_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "merchant_product_skus" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_product_id" uuid NOT NULL,
	"combo_key" text NOT NULL,
	"label" text NOT NULL,
	"price" integer NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "merchant_product_skus_status_valid" CHECK ("merchant_product_skus"."status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "merchant_product_skus_price_valid" CHECK ("merchant_product_skus"."price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "merchant_product_variant_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_product_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "merchant_product_variant_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "merchant_product_photos" ADD CONSTRAINT "merchant_product_photos_merchant_product_id_merchant_products_id_fk" FOREIGN KEY ("merchant_product_id") REFERENCES "public"."merchant_products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_product_photos" ADD CONSTRAINT "merchant_product_photos_photo_asset_id_file_assets_id_fk" FOREIGN KEY ("photo_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_product_skus" ADD CONSTRAINT "merchant_product_skus_merchant_product_id_merchant_products_id_fk" FOREIGN KEY ("merchant_product_id") REFERENCES "public"."merchant_products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_product_variant_groups" ADD CONSTRAINT "merchant_product_variant_groups_merchant_product_id_merchant_products_id_fk" FOREIGN KEY ("merchant_product_id") REFERENCES "public"."merchant_products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_product_variant_options" ADD CONSTRAINT "merchant_product_variant_options_group_id_merchant_product_variant_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."merchant_product_variant_groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merchant_product_photos_product_index" ON "merchant_product_photos" USING btree ("merchant_product_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_product_skus_combo_unique" ON "merchant_product_skus" USING btree ("merchant_product_id","combo_key");--> statement-breakpoint
CREATE INDEX "merchant_product_variant_groups_product_index" ON "merchant_product_variant_groups" USING btree ("merchant_product_id");--> statement-breakpoint
CREATE INDEX "merchant_product_variant_options_group_index" ON "merchant_product_variant_options" USING btree ("group_id");