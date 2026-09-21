CREATE TABLE "driver_locations" (
	"driver_id" uuid PRIMARY KEY NOT NULL,
	"latitude" numeric(9, 6) NOT NULL,
	"longitude" numeric(9, 6) NOT NULL,
	"accuracy_m" integer,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "driver_locations_range_valid" CHECK ("driver_locations"."latitude" between -90 and 90 and "driver_locations"."longitude" between -180 and 180)
);
--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "stay_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "driver_locations" ADD CONSTRAINT "driver_locations_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- Drivers already waiting when this migration runs keep a sensible place in the FIFO queue.
UPDATE "drivers" SET "stay_since" = "updated_at" WHERE "current_operational_state" = 'STAY' AND "stay_since" IS NULL;
