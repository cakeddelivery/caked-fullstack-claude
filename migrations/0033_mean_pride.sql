CREATE TABLE "merchant_banner_placements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"price" integer NOT NULL,
	"duration_days" integer NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "merchant_banner_placements_price_valid" CHECK ("merchant_banner_placements"."price" >= 0),
	CONSTRAINT "merchant_banner_placements_duration_valid" CHECK ("merchant_banner_placements"."duration_days" >= 1),
	CONSTRAINT "merchant_banner_placements_status_valid" CHECK ("merchant_banner_placements"."status" in ('ACTIVE', 'INACTIVE'))
);
--> statement-breakpoint
CREATE TABLE "merchant_banner_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"placement_id" uuid NOT NULL,
	"banner_image_asset_id" uuid NOT NULL,
	"payment_proof_asset_id" uuid NOT NULL,
	"price_amount" integer NOT NULL,
	"duration_days" integer NOT NULL,
	"status" text DEFAULT 'SUBMITTED' NOT NULL,
	"rejection_reason" text,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "merchant_banner_submissions_status_valid" CHECK ("merchant_banner_submissions"."status" in ('SUBMITTED', 'APPROVED', 'REJECTED')),
	CONSTRAINT "merchant_banner_submissions_price_valid" CHECK ("merchant_banner_submissions"."price_amount" >= 0),
	CONSTRAINT "merchant_banner_submissions_duration_valid" CHECK ("merchant_banner_submissions"."duration_days" >= 1)
);
--> statement-breakpoint
ALTER TABLE "merchant_banner_placements" ADD CONSTRAINT "merchant_banner_placements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_banner_submissions" ADD CONSTRAINT "merchant_banner_submissions_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_banner_submissions" ADD CONSTRAINT "merchant_banner_submissions_placement_id_merchant_banner_placements_id_fk" FOREIGN KEY ("placement_id") REFERENCES "public"."merchant_banner_placements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_banner_submissions" ADD CONSTRAINT "merchant_banner_submissions_banner_image_asset_id_file_assets_id_fk" FOREIGN KEY ("banner_image_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_banner_submissions" ADD CONSTRAINT "merchant_banner_submissions_payment_proof_asset_id_file_assets_id_fk" FOREIGN KEY ("payment_proof_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_banner_submissions" ADD CONSTRAINT "merchant_banner_submissions_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merchant_banner_submissions_merchant_index" ON "merchant_banner_submissions" USING btree ("merchant_id","status");--> statement-breakpoint
CREATE INDEX "merchant_banner_submissions_active_window_index" ON "merchant_banner_submissions" USING btree ("status","starts_at","ends_at");