CREATE TABLE "merchant_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"owner_name" text NOT NULL,
	"whatsapp_number" text NOT NULL,
	"email" text NOT NULL,
	"outlet_name" text NOT NULL,
	"outlet_name_normalized" text NOT NULL,
	"merchant_type" text NOT NULL,
	"address_text" text NOT NULL,
	"region_name" text NOT NULL,
	"contact_reference" text,
	"consent_accepted_at" timestamp with time zone NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"merchant_id" uuid,
	CONSTRAINT "merchant_applications_status_valid" CHECK ("merchant_applications"."status" in ('PENDING', 'APPROVED', 'REJECTED')),
	CONSTRAINT "merchant_applications_type_valid" CHECK ("merchant_applications"."merchant_type" in ('FOOD', 'SHOP'))
);
--> statement-breakpoint
CREATE TABLE "user_passwords" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"password_hash" text NOT NULL,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD CONSTRAINT "merchant_applications_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD CONSTRAINT "merchant_applications_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_passwords" ADD CONSTRAINT "user_passwords_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merchant_applications_status_index" ON "merchant_applications" USING btree ("status","submitted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_applications_pending_phone" ON "merchant_applications" USING btree ("whatsapp_number") WHERE "merchant_applications"."status" = 'PENDING';--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_applications_pending_email" ON "merchant_applications" USING btree (lower("email")) WHERE "merchant_applications"."status" = 'PENDING';--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_applications_pending_outlet" ON "merchant_applications" USING btree ("outlet_name_normalized") WHERE "merchant_applications"."status" = 'PENDING';