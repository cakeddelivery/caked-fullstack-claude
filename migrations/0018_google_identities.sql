CREATE TABLE "account_google_identities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"google_sub" text NOT NULL,
	"email" text NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "account_google_identities" ADD CONSTRAINT "account_google_identities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_google_user_active_unique" ON "account_google_identities" USING btree ("user_id") WHERE "account_google_identities"."revoked_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "account_google_sub_active_unique" ON "account_google_identities" USING btree ("google_sub") WHERE "account_google_identities"."revoked_at" is null;