CREATE TABLE "merchant_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_type" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "merchant_categories_type_valid" CHECK ("merchant_categories"."merchant_type" in ('FOOD', 'SHOP')),
	CONSTRAINT "merchant_categories_status_valid" CHECK ("merchant_categories"."status" in ('ACTIVE', 'INACTIVE'))
);
--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD COLUMN "logo_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD COLUMN "front_photo_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD COLUMN "latitude" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD COLUMN "longitude" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "front_photo_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "latitude" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "longitude" numeric(9, 6);--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_categories_type_name_unique" ON "merchant_categories" USING btree ("merchant_type","name") WHERE "merchant_categories"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD CONSTRAINT "merchant_applications_category_id_merchant_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."merchant_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD CONSTRAINT "merchant_applications_logo_asset_id_file_assets_id_fk" FOREIGN KEY ("logo_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD CONSTRAINT "merchant_applications_front_photo_asset_id_file_assets_id_fk" FOREIGN KEY ("front_photo_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_front_photo_asset_id_file_assets_id_fk" FOREIGN KEY ("front_photo_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_category_id_merchant_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."merchant_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
INSERT INTO "merchant_categories" ("merchant_type", "name", "sort_order") VALUES
('FOOD', 'Makanan Berat', 1), ('FOOD', 'Ayam & Bebek', 2), ('FOOD', 'Bakso & Mie', 3), ('FOOD', 'Seafood', 4),
('FOOD', 'Snack & Camilan', 5), ('FOOD', 'Minuman', 6), ('FOOD', 'Kopi & Teh', 7), ('FOOD', 'Dessert & Kue', 8),
('SHOP', 'Sembako', 1), ('SHOP', 'Minimarket', 2), ('SHOP', 'Kebutuhan Rumah', 3), ('SHOP', 'Bahan Kue', 4),
('SHOP', 'Pakaian', 5), ('SHOP', 'Elektronik', 6), ('SHOP', 'Atk & Mainan', 7), ('SHOP', 'Pakan & Perlengkapan Hewan', 8), ('SHOP', 'Bahan Bangunan', 9);
