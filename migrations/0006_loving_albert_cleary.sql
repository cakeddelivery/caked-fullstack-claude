CREATE TABLE "additional_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"calculation" text NOT NULL,
	"ratio_percent" numeric(5, 2),
	"minimum_amount" integer DEFAULT 0 NOT NULL,
	"fixed_amount" integer,
	"threshold_amount" integer,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "additional_charges_code_unique" UNIQUE("code"),
	CONSTRAINT "additional_charges_code_valid" CHECK ("additional_charges"."code" in ('ORDER', 'EXTRA_STOP', 'WAITING', 'NIGHT', 'RAIN', 'OUT_OF_OPERATION', 'ROUND_TRIP')),
	CONSTRAINT "additional_charges_calculation_valid" CHECK ("additional_charges"."calculation" in ('RATIO', 'FIXED')),
	CONSTRAINT "additional_charges_status_valid" CHECK ("additional_charges"."status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "additional_charges_amounts_valid" CHECK ("additional_charges"."minimum_amount" >= 0 and ("additional_charges"."ratio_percent" is null or "additional_charges"."ratio_percent" between 0 and 100))
);
--> statement-breakpoint
CREATE TABLE "commission_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_type_id" uuid NOT NULL,
	"percent" numeric(5, 2) NOT NULL,
	"effective_start" timestamp with time zone DEFAULT now() NOT NULL,
	"effective_end" timestamp with time zone,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commission_rules_percent_valid" CHECK ("commission_rules"."percent" between 0 and 100),
	CONSTRAINT "commission_rules_status_valid" CHECK ("commission_rules"."status" in ('ACTIVE', 'SUPERSEDED'))
);
--> statement-breakpoint
CREATE TABLE "operating_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"area_id" uuid NOT NULL,
	"opens_at" text DEFAULT '07:00' NOT NULL,
	"closes_at" text DEFAULT '22:00' NOT NULL,
	"night_starts_at" text DEFAULT '18:00' NOT NULL,
	"night_ends_at" text DEFAULT '22:00' NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operating_hours_area_id_unique" UNIQUE("area_id"),
	CONSTRAINT "operating_hours_format_valid" CHECK ("operating_hours"."opens_at" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "operating_hours"."closes_at" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "operating_hours"."night_starts_at" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "operating_hours"."night_ends_at" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
--> statement-breakpoint
CREATE TABLE "service_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"service_family" text NOT NULL,
	"fare_ratio" numeric(6, 3) DEFAULT '1' NOT NULL,
	"minimum_fare" integer DEFAULT 0 NOT NULL,
	"same_direction_surcharge" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "service_types_code_unique" UNIQUE("code"),
	CONSTRAINT "service_types_status_valid" CHECK ("service_types"."status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "service_types_pricing_valid" CHECK ("service_types"."fare_ratio" > 0 and "service_types"."minimum_fare" >= 0 and "service_types"."same_direction_surcharge" >= 0)
);
--> statement-breakpoint
CREATE TABLE "setup_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"area_id" uuid NOT NULL,
	"region_name" text NOT NULL,
	"region_key" text NOT NULL,
	"tariff_type" text NOT NULL,
	"amount" integer NOT NULL,
	"effective_start" timestamp with time zone DEFAULT now() NOT NULL,
	"effective_end" timestamp with time zone,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "setup_charges_type_valid" CHECK ("setup_charges"."tariff_type" in ('LAMKOT', 'NO_LAMKOT')),
	CONSTRAINT "setup_charges_status_valid" CHECK ("setup_charges"."status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "setup_charges_amount_valid" CHECK ("setup_charges"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_service_type_id_service_types_id_fk" FOREIGN KEY ("service_type_id") REFERENCES "public"."service_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operating_hours" ADD CONSTRAINT "operating_hours_area_id_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."areas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operating_hours" ADD CONSTRAINT "operating_hours_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "setup_charges" ADD CONSTRAINT "setup_charges_area_id_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."areas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "setup_charges" ADD CONSTRAINT "setup_charges_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commission_rules_active_unique" ON "commission_rules" USING btree ("service_type_id") WHERE "commission_rules"."status" = 'ACTIVE';--> statement-breakpoint
CREATE UNIQUE INDEX "setup_charges_active_unique" ON "setup_charges" USING btree ("area_id","region_key","tariff_type") WHERE "setup_charges"."status" = 'ACTIVE' and "setup_charges"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "setup_charges_lookup_index" ON "setup_charges" USING btree ("area_id","status","region_key");