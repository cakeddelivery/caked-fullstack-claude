CREATE TABLE "step_up_challenges" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"whatsapp_number" text NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"delivery_status" text DEFAULT 'PENDING' NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "step_up_attempt_bounds" CHECK ("step_up_challenges"."attempts" >= 0 and "step_up_challenges"."attempts" <= "step_up_challenges"."max_attempts" and "step_up_challenges"."max_attempts" = 5)
);
--> statement-breakpoint
ALTER TABLE "rbac_idempotency" ADD COLUMN "result" jsonb;--> statement-breakpoint
ALTER TABLE "step_up_challenges" ADD CONSTRAINT "step_up_challenges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "step_up_challenges" ADD CONSTRAINT "step_up_challenges_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "step_up_challenges" ADD CONSTRAINT "step_up_challenges_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "step_up_account_issued_index" ON "step_up_challenges" USING btree ("user_id","issued_at");--> statement-breakpoint
CREATE INDEX "step_up_phone_issued_index" ON "step_up_challenges" USING btree ("whatsapp_number","issued_at");