CREATE TABLE "merchant_branches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"address" text NOT NULL,
	"latitude" numeric(9, 6),
	"longitude" numeric(9, 6),
	"operating_status" text DEFAULT 'OPEN' NOT NULL,
	"verification_status" text DEFAULT 'VERIFIED' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "merchant_branches_operating_valid" CHECK ("merchant_branches"."operating_status" in ('OPEN', 'CLOSED')),
	CONSTRAINT "merchant_branches_verification_valid" CHECK ("merchant_branches"."verification_status" in ('PENDING', 'VERIFIED', 'REJECTED'))
);
--> statement-breakpoint
CREATE TABLE "merchant_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_branch_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_normalized" text NOT NULL,
	"category" text,
	"price" integer NOT NULL,
	"description" text,
	"photo_asset_id" uuid,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "merchant_products_status_valid" CHECK ("merchant_products"."status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "merchant_products_price_valid" CHECK ("merchant_products"."price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "merchant_staff" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"staff_role" text DEFAULT 'STAFF' NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"invited_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "merchant_staff_role_valid" CHECK ("merchant_staff"."staff_role" in ('OWNER', 'STAFF')),
	CONSTRAINT "merchant_staff_status_valid" CHECK ("merchant_staff"."status" in ('ACTIVE', 'INACTIVE'))
);
--> statement-breakpoint
CREATE TABLE "merchants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_normalized" text NOT NULL,
	"slug" text NOT NULL,
	"merchant_type" text NOT NULL,
	"logo_asset_id" uuid,
	"contact_reference" text,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"verification_status" text DEFAULT 'PENDING' NOT NULL,
	"area_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "merchants_owner_id_unique" UNIQUE("owner_id"),
	CONSTRAINT "merchants_status_valid" CHECK ("merchants"."status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "merchants_verification_valid" CHECK ("merchants"."verification_status" in ('PENDING', 'VERIFIED', 'REJECTED')),
	CONSTRAINT "merchants_type_valid" CHECK ("merchants"."merchant_type" in ('FOOD', 'SHOP'))
);
--> statement-breakpoint
ALTER TABLE "merchant_branches" ADD CONSTRAINT "merchant_branches_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_products" ADD CONSTRAINT "merchant_products_merchant_branch_id_merchant_branches_id_fk" FOREIGN KEY ("merchant_branch_id") REFERENCES "public"."merchant_branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_products" ADD CONSTRAINT "merchant_products_photo_asset_id_file_assets_id_fk" FOREIGN KEY ("photo_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_staff" ADD CONSTRAINT "merchant_staff_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_staff" ADD CONSTRAINT "merchant_staff_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_staff" ADD CONSTRAINT "merchant_staff_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_logo_asset_id_file_assets_id_fk" FOREIGN KEY ("logo_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_area_id_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."areas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merchant_branches_merchant_index" ON "merchant_branches" USING btree ("merchant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_products_branch_name_unique" ON "merchant_products" USING btree ("merchant_branch_id","name_normalized") WHERE "merchant_products"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "merchant_products_branch_status_index" ON "merchant_products" USING btree ("merchant_branch_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_staff_merchant_user_unique" ON "merchant_staff" USING btree ("merchant_id","user_id") WHERE "merchant_staff"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "merchants_slug_unique" ON "merchants" USING btree ("slug") WHERE "merchants"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "merchants_area_status_index" ON "merchants" USING btree ("area_id","status");