CREATE TABLE "merchant_promos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_branch_id" uuid NOT NULL,
	"name" text NOT NULL,
	"discount_type" text NOT NULL,
	"discount_percent" integer,
	"discount_amount" integer,
	"max_discount_amount" integer,
	"min_subtotal_amount" integer DEFAULT 0 NOT NULL,
	"product_ids" jsonb,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "merchant_promos_status_valid" CHECK ("merchant_promos"."status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "merchant_promos_discount_type_valid" CHECK ("merchant_promos"."discount_type" in ('PERCENT', 'FIXED')),
	CONSTRAINT "merchant_promos_discount_shape_valid" CHECK (("merchant_promos"."discount_type" = 'PERCENT' and "merchant_promos"."discount_percent" between 1 and 100 and "merchant_promos"."discount_amount" is null) or ("merchant_promos"."discount_type" = 'FIXED' and "merchant_promos"."discount_amount" > 0 and "merchant_promos"."discount_percent" is null)),
	CONSTRAINT "merchant_promos_max_discount_valid" CHECK ("merchant_promos"."max_discount_amount" is null or "merchant_promos"."max_discount_amount" > 0),
	CONSTRAINT "merchant_promos_min_subtotal_valid" CHECK ("merchant_promos"."min_subtotal_amount" >= 0),
	CONSTRAINT "merchant_promos_period_valid" CHECK ("merchant_promos"."starts_at" is null or "merchant_promos"."ends_at" is null or "merchant_promos"."starts_at" < "merchant_promos"."ends_at")
);
--> statement-breakpoint
ALTER TABLE "merchant_promos" ADD CONSTRAINT "merchant_promos_merchant_branch_id_merchant_branches_id_fk" FOREIGN KEY ("merchant_branch_id") REFERENCES "public"."merchant_branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merchant_promos_branch_status_index" ON "merchant_promos" USING btree ("merchant_branch_id","status");