ALTER TABLE "staff_shift_reports" ADD COLUMN "saved_contact_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_shift_reports" ADD COLUMN "cancel_break_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_shift_reports" ADD COLUMN "cancel_sudden_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_shift_reports" ADD COLUMN "shift_started_at" timestamp with time zone;