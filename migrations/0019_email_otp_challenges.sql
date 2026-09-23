CREATE TABLE "email_otp_challenges" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"purpose" text NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"delivery_status" text DEFAULT 'PENDING' NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "email_otp_attempt_bounds" CHECK ("email_otp_challenges"."attempts" >= 0 and "email_otp_challenges"."attempts" <= "email_otp_challenges"."max_attempts")
);
--> statement-breakpoint
CREATE INDEX "email_otp_identity_issued_index" ON "email_otp_challenges" USING btree ("email","issued_at");