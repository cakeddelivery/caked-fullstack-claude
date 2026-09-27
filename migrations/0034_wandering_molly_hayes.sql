CREATE TABLE "merchant_branch_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_branch_id" uuid NOT NULL,
	"day_of_week" integer NOT NULL,
	"opens_at" text NOT NULL,
	"closes_at" text NOT NULL,
	CONSTRAINT "merchant_branch_hours_day_valid" CHECK ("merchant_branch_hours"."day_of_week" between 0 and 6),
	CONSTRAINT "merchant_branch_hours_format_valid" CHECK ("merchant_branch_hours"."opens_at" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "merchant_branch_hours"."closes_at" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
--> statement-breakpoint
CREATE TABLE "merchant_settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"kind" text DEFAULT 'AUTO' NOT NULL,
	"period_start" timestamp with time zone,
	"period_end" timestamp with time zone,
	"order_count" integer DEFAULT 0 NOT NULL,
	"gross_sales" integer DEFAULT 0 NOT NULL,
	"admin_fee_total" integer DEFAULT 0 NOT NULL,
	"net_amount" integer NOT NULL,
	"balance_before" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merchant_settlements_kind_valid" CHECK ("merchant_settlements"."kind" in ('AUTO', 'MANUAL_ADJUSTMENT'))
);
--> statement-breakpoint
ALTER TABLE "merchant_promos" DROP CONSTRAINT "merchant_promos_discount_type_valid";--> statement-breakpoint
ALTER TABLE "merchant_promos" DROP CONSTRAINT "merchant_promos_discount_shape_valid";--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "rating_summary" jsonb;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN "balance_amount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "merchant_branch_hours" ADD CONSTRAINT "merchant_branch_hours_merchant_branch_id_merchant_branches_id_fk" FOREIGN KEY ("merchant_branch_id") REFERENCES "public"."merchant_branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_settlements" ADD CONSTRAINT "merchant_settlements_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_settlements" ADD CONSTRAINT "merchant_settlements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_branch_hours_branch_day_unique" ON "merchant_branch_hours" USING btree ("merchant_branch_id","day_of_week");--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_settlements_merchant_period_unique" ON "merchant_settlements" USING btree ("merchant_id","period_start") WHERE "merchant_settlements"."kind" = 'AUTO';--> statement-breakpoint
CREATE INDEX "merchant_settlements_merchant_index" ON "merchant_settlements" USING btree ("merchant_id","created_at");--> statement-breakpoint
ALTER TABLE "merchant_promos" ADD CONSTRAINT "merchant_promos_discount_type_valid" CHECK ("merchant_promos"."discount_type" in ('PERCENT', 'FIXED', 'FREE_ONGKIR'));--> statement-breakpoint
ALTER TABLE "merchant_promos" ADD CONSTRAINT "merchant_promos_discount_shape_valid" CHECK (("merchant_promos"."discount_type" = 'PERCENT' and "merchant_promos"."discount_percent" between 1 and 100 and "merchant_promos"."discount_amount" is null) or ("merchant_promos"."discount_type" = 'FIXED' and "merchant_promos"."discount_amount" > 0 and "merchant_promos"."discount_percent" is null) or ("merchant_promos"."discount_type" = 'FREE_ONGKIR' and "merchant_promos"."discount_amount" >= 1000 and "merchant_promos"."discount_percent" is null));--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_balance_floor_valid" CHECK ("merchants"."balance_amount" >= -50000);