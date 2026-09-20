CREATE TABLE "driver_attendance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver_id" uuid NOT NULL,
	"attendance_type" text NOT NULL,
	"business_date" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"photo_asset_id" uuid,
	"latitude" numeric(9, 6),
	"longitude" numeric(9, 6),
	"accuracy_m" integer,
	"location_note" text,
	"geofence_status" text NOT NULL,
	"distance_m" integer,
	"dresscode_status" text DEFAULT 'UNCHECKED' NOT NULL,
	CONSTRAINT "driver_attendance_type_valid" CHECK ("driver_attendance"."attendance_type" in ('CHECK_IN', 'CHECK_OUT')),
	CONSTRAINT "driver_attendance_geofence_valid" CHECK ("driver_attendance"."geofence_status" in ('INSIDE', 'OUTSIDE', 'UNKNOWN', 'DISABLED'))
);
--> statement-breakpoint
CREATE TABLE "driver_status_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver_id" uuid NOT NULL,
	"from_state" text NOT NULL,
	"to_state" text NOT NULL,
	"reason" text,
	"source" text NOT NULL,
	"actor_id" uuid,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "driver_status_events_source_valid" CHECK ("driver_status_events"."source" in ('DRIVER', 'ADMIN', 'SYSTEM'))
);
--> statement-breakpoint
CREATE TABLE "geofence_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"area_id" uuid NOT NULL,
	"name" text NOT NULL,
	"latitude" numeric(9, 6) NOT NULL,
	"longitude" numeric(9, 6) NOT NULL,
	"radius_m" integer NOT NULL,
	"enforced" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "geofence_radius_valid" CHECK ("geofence_configs"."radius_m" between 50 and 100000),
	CONSTRAINT "geofence_status_valid" CHECK ("geofence_configs"."status" in ('ACTIVE', 'INACTIVE'))
);
--> statement-breakpoint
ALTER TABLE "driver_attendance" ADD CONSTRAINT "driver_attendance_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_attendance" ADD CONSTRAINT "driver_attendance_photo_asset_id_file_assets_id_fk" FOREIGN KEY ("photo_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_status_events" ADD CONSTRAINT "driver_status_events_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_status_events" ADD CONSTRAINT "driver_status_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geofence_configs" ADD CONSTRAINT "geofence_configs_area_id_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."areas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "driver_attendance_driver_date_index" ON "driver_attendance" USING btree ("driver_id","business_date");--> statement-breakpoint
CREATE UNIQUE INDEX "driver_attendance_once_per_type_day" ON "driver_attendance" USING btree ("driver_id","business_date","attendance_type");--> statement-breakpoint
CREATE INDEX "driver_status_events_driver_index" ON "driver_status_events" USING btree ("driver_id","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "geofence_active_area_unique" ON "geofence_configs" USING btree ("area_id") WHERE "geofence_configs"."status" = 'ACTIVE' and "geofence_configs"."deleted_at" is null;