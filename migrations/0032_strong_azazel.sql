CREATE TABLE "merchant_fee_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"amount" integer NOT NULL,
	"effective_start" timestamp with time zone DEFAULT now() NOT NULL,
	"effective_end" timestamp with time zone,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merchant_fee_rules_amount_valid" CHECK ("merchant_fee_rules"."amount" >= 0),
	CONSTRAINT "merchant_fee_rules_status_valid" CHECK ("merchant_fee_rules"."status" in ('ACTIVE', 'SUPERSEDED'))
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "merchant_fee_amount" integer;--> statement-breakpoint
ALTER TABLE "merchant_fee_rules" ADD CONSTRAINT "merchant_fee_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_fee_rules_active_unique" ON "merchant_fee_rules" USING btree ("status") WHERE "merchant_fee_rules"."status" = 'ACTIVE';