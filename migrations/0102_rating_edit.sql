ALTER TABLE "ratings" ADD COLUMN "edited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ratings" ADD COLUMN "previous_score" integer;--> statement-breakpoint
ALTER TABLE "ratings" ADD COLUMN "previous_review" text;--> statement-breakpoint
ALTER TABLE "ratings" ADD COLUMN "previous_reason_code" text;