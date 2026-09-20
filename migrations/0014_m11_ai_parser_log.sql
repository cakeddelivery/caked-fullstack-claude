CREATE TABLE "ai_parser_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"request_id" text NOT NULL,
	"model" text NOT NULL,
	"status" text NOT NULL,
	"error_code" text,
	"service_detected" text,
	"confidence" numeric(3, 2),
	"text_length" integer NOT NULL,
	"matches" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_parser_status_valid" CHECK ("ai_parser_logs"."status" in ('OK', 'ERROR'))
);
--> statement-breakpoint
ALTER TABLE "ai_parser_logs" ADD CONSTRAINT "ai_parser_logs_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_parser_logs_created_index" ON "ai_parser_logs" USING btree ("created_at");