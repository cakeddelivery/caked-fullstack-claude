CREATE TABLE "driver_leaves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"start_date" text NOT NULL,
	"days" integer NOT NULL,
	"note" text NOT NULL,
	"photo_asset_ids" jsonb NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"submitted_by" uuid NOT NULL,
	"submitted_by_type" text NOT NULL,
	"charges" jsonb,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "driver_leaves_reason_valid" CHECK ("driver_leaves"."reason" in ('ACARA_KELUARGA', 'SAKIT', 'MUSIBAH')),
	CONSTRAINT "driver_leaves_status_valid" CHECK ("driver_leaves"."status" in ('PENDING', 'APPROVED', 'REJECTED')),
	CONSTRAINT "driver_leaves_days_valid" CHECK ("driver_leaves"."days" between 1 and 14),
	CONSTRAINT "driver_leaves_by_valid" CHECK ("driver_leaves"."submitted_by_type" in ('DRIVER', 'ADMIN'))
);
--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "dues_exempt" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "penalty_exempt" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "driver_leaves" ADD CONSTRAINT "driver_leaves_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_leaves" ADD CONSTRAINT "driver_leaves_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_leaves" ADD CONSTRAINT "driver_leaves_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "driver_leaves_driver_index" ON "driver_leaves" USING btree ("driver_id","start_date");--> statement-breakpoint
CREATE INDEX "driver_leaves_status_index" ON "driver_leaves" USING btree ("status","created_at");