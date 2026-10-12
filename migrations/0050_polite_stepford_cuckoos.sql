CREATE TABLE "driver_weekly_close_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"week_start" text NOT NULL,
	"status" text NOT NULL,
	"trigger" text NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"run_by" uuid,
	CONSTRAINT "driver_weekly_close_runs_week_start_unique" UNIQUE("week_start"),
	CONSTRAINT "driver_weekly_close_status_valid" CHECK ("driver_weekly_close_runs"."status" in ('RUNNING', 'COMPLETED', 'FAILED'))
);
--> statement-breakpoint
ALTER TABLE "driver_weekly_close_runs" ADD CONSTRAINT "driver_weekly_close_runs_run_by_users_id_fk" FOREIGN KEY ("run_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;