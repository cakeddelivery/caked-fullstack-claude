CREATE TABLE "service_quantity_tiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_code" text NOT NULL,
	"min_qty" integer NOT NULL,
	"max_qty" integer,
	"ratio_percent" numeric(5, 2) DEFAULT '0' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "service_quantity_tiers_status_valid" CHECK ("service_quantity_tiers"."status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "service_quantity_tiers_range_valid" CHECK ("service_quantity_tiers"."min_qty" >= 0 and ("service_quantity_tiers"."max_qty" is null or "service_quantity_tiers"."max_qty" >= "service_quantity_tiers"."min_qty")),
	CONSTRAINT "service_quantity_tiers_ratio_valid" CHECK ("service_quantity_tiers"."ratio_percent" >= 0 and "service_quantity_tiers"."ratio_percent" <= 1000)
);
--> statement-breakpoint
CREATE TABLE "service_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_family" text NOT NULL,
	"name" text NOT NULL,
	"name_normalized" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "service_units_family_valid" CHECK ("service_units"."service_family" in ('MARKETPLACE', 'DELIVERY', 'RIDE')),
	CONSTRAINT "service_units_status_valid" CHECK ("service_units"."status" in ('ACTIVE', 'INACTIVE'))
);
--> statement-breakpoint
ALTER TABLE "service_quantity_tiers" ADD CONSTRAINT "service_quantity_tiers_service_code_service_types_code_fk" FOREIGN KEY ("service_code") REFERENCES "public"."service_types"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "service_quantity_tiers_service_index" ON "service_quantity_tiers" USING btree ("service_code","status");--> statement-breakpoint
CREATE UNIQUE INDEX "service_units_family_name_unique" ON "service_units" USING btree ("service_family","name_normalized") WHERE "service_units"."deleted_at" is null;