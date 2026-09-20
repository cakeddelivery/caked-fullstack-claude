CREATE TABLE "transfer_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"claim_number" text NOT NULL,
	"driver_id" uuid NOT NULL,
	"status" text DEFAULT 'SUBMITTED' NOT NULL,
	"total_amount" integer NOT NULL,
	"items" jsonb NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"pay_proof_asset_id" uuid,
	CONSTRAINT "transfer_claims_claim_number_unique" UNIQUE("claim_number"),
	CONSTRAINT "transfer_claims_status_valid" CHECK ("transfer_claims"."status" in ('SUBMITTED', 'PAID_OUT', 'REJECTED')),
	CONSTRAINT "transfer_claims_amount_valid" CHECK ("transfer_claims"."total_amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "claim_id" uuid;--> statement-breakpoint
ALTER TABLE "transfer_claims" ADD CONSTRAINT "transfer_claims_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_claims" ADD CONSTRAINT "transfer_claims_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_claims" ADD CONSTRAINT "transfer_claims_pay_proof_asset_id_file_assets_id_fk" FOREIGN KEY ("pay_proof_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transfer_claims_driver_index" ON "transfer_claims" USING btree ("driver_id","submitted_at");--> statement-breakpoint
CREATE INDEX "transfer_claims_status_index" ON "transfer_claims" USING btree ("status","submitted_at");