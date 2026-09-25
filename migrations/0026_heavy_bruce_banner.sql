CREATE TABLE "driver_announcement_reads" (
	"announcement_id" uuid NOT NULL,
	"driver_id" uuid NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "driver_announcement_reads_announcement_id_driver_id_pk" PRIMARY KEY("announcement_id","driver_id")
);
--> statement-breakpoint
CREATE TABLE "driver_announcements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "driver_announcement_reads" ADD CONSTRAINT "driver_announcement_reads_announcement_id_driver_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "public"."driver_announcements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_announcement_reads" ADD CONSTRAINT "driver_announcement_reads_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_announcements" ADD CONSTRAINT "driver_announcements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "driver_announcements_created_index" ON "driver_announcements" USING btree ("created_at");