ALTER TABLE "driver_applications" ADD COLUMN "interview_token" text;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD COLUMN "interview_response" text;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD COLUMN "interview_response_note" text;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD COLUMN "interview_responded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD COLUMN "interview_reminder_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD COLUMN "interview_attendance" text;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD COLUMN "interview_attendance_marked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD COLUMN "interview_attendance_marked_by" uuid;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD CONSTRAINT "driver_applications_interview_attendance_marked_by_users_id_fk" FOREIGN KEY ("interview_attendance_marked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "driver_applications_interview_token" ON "driver_applications" USING btree ("interview_token") WHERE "driver_applications"."interview_token" is not null;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD CONSTRAINT "driver_applications_interview_response_valid" CHECK ("driver_applications"."interview_response" is null or "driver_applications"."interview_response" in ('ATTENDING', 'DECLINED', 'RESCHEDULE'));--> statement-breakpoint
ALTER TABLE "driver_applications" ADD CONSTRAINT "driver_applications_interview_attendance_valid" CHECK ("driver_applications"."interview_attendance" is null or "driver_applications"."interview_attendance" in ('ARRIVED', 'NO_SHOW'));