CREATE TABLE "region_boundaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"area_id" uuid NOT NULL,
	"region_key" text NOT NULL,
	"region_name" text NOT NULL,
	"geometry" jsonb NOT NULL,
	"min_lng" double precision NOT NULL,
	"min_lat" double precision NOT NULL,
	"max_lng" double precision NOT NULL,
	"max_lat" double precision NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"source" text NOT NULL,
	"match_type" text NOT NULL,
	"confidence" integer DEFAULT 0 NOT NULL,
	"source_name" text,
	"source_ref" text,
	"note" text,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "region_boundaries_status_valid" CHECK ("region_boundaries"."status" in ('ACTIVE', 'PENDING', 'REJECTED')),
	CONSTRAINT "region_boundaries_source_valid" CHECK ("region_boundaries"."source" in ('OSM', 'UPLOAD', 'MANUAL')),
	CONSTRAINT "region_boundaries_match_valid" CHECK ("region_boundaries"."match_type" in ('EXACT', 'AUTO_FUZZY', 'PENDING', 'MANUAL'))
);
--> statement-breakpoint
ALTER TABLE "region_boundaries" ADD CONSTRAINT "region_boundaries_area_id_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."areas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "region_boundaries" ADD CONSTRAINT "region_boundaries_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "region_boundaries_region_unique" ON "region_boundaries" USING btree ("area_id","region_key") WHERE "region_boundaries"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "region_boundaries_lookup_index" ON "region_boundaries" USING btree ("status","min_lng","max_lng");