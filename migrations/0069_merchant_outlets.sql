ALTER TABLE "outlet_submissions" ALTER COLUMN "whatsapp_number" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD COLUMN "claim_outlet_id" uuid;--> statement-breakpoint
ALTER TABLE "outlet_submissions" ADD COLUMN "owner_whatsapp" text;--> statement-breakpoint
ALTER TABLE "outlet_submissions" ADD COLUMN "open_time" text;--> statement-breakpoint
ALTER TABLE "outlet_submissions" ADD COLUMN "close_time" text;--> statement-breakpoint
ALTER TABLE "outlets" ADD COLUMN "owner_whatsapp" text;--> statement-breakpoint
ALTER TABLE "outlets" ADD COLUMN "open_time" text;--> statement-breakpoint
ALTER TABLE "outlets" ADD COLUMN "close_time" text;--> statement-breakpoint
ALTER TABLE "outlets" ADD COLUMN "front_photo_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "outlets" ADD COLUMN "menu_photo_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "outlets" ADD COLUMN "claimed_merchant_id" uuid;--> statement-breakpoint
ALTER TABLE "outlets" ADD COLUMN "claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD CONSTRAINT "merchant_applications_claim_outlet_id_outlets_id_fk" FOREIGN KEY ("claim_outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlets" ADD CONSTRAINT "outlets_front_photo_asset_id_file_assets_id_fk" FOREIGN KEY ("front_photo_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlets" ADD CONSTRAINT "outlets_menu_photo_asset_id_file_assets_id_fk" FOREIGN KEY ("menu_photo_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlets" ADD CONSTRAINT "outlets_claimed_merchant_id_merchants_id_fk" FOREIGN KEY ("claimed_merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_applications_pending_claim" ON "merchant_applications" USING btree ("claim_outlet_id") WHERE "merchant_applications"."status" = 'PENDING' and "merchant_applications"."claim_outlet_id" is not null;--> statement-breakpoint
CREATE INDEX "outlets_claimed_merchant_index" ON "outlets" USING btree ("claimed_merchant_id") WHERE "outlets"."claimed_merchant_id" is not null;--> statement-breakpoint
ALTER TABLE "outlets" ADD CONSTRAINT "outlets_hours_valid" CHECK (("outlets"."open_time" is null and "outlets"."close_time" is null) or ("outlets"."open_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "outlets"."close_time" ~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$'));--> statement-breakpoint
UPDATE "outlets" o SET "front_photo_asset_id" = s."front_photo_asset_id", "menu_photo_asset_id" = s."menu_photo_asset_id" FROM "outlet_submissions" s WHERE s."outlet_id" = o."id" AND s."status" = 'APPROVED';
