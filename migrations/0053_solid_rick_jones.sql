CREATE TABLE "driver_refund_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_number" text NOT NULL,
	"driver_id" uuid NOT NULL,
	"status" text DEFAULT 'SUBMITTED' NOT NULL,
	"amount" integer NOT NULL,
	"reason" text,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"pay_proof_asset_id" uuid,
	"paid_amount" integer,
	CONSTRAINT "driver_refund_requests_request_number_unique" UNIQUE("request_number"),
	CONSTRAINT "driver_refund_requests_status_valid" CHECK ("driver_refund_requests"."status" in ('SUBMITTED', 'CANCELLED', 'APPROVED', 'REJECTED')),
	CONSTRAINT "driver_refund_requests_amount_valid" CHECK ("driver_refund_requests"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "account_transactions" DROP CONSTRAINT "account_transactions_source_valid";--> statement-breakpoint
ALTER TABLE "driver_balance_entries" DROP CONSTRAINT "driver_balance_type_valid";--> statement-breakpoint
ALTER TABLE "driver_refund_requests" ADD CONSTRAINT "driver_refund_requests_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_refund_requests" ADD CONSTRAINT "driver_refund_requests_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_refund_requests" ADD CONSTRAINT "driver_refund_requests_pay_proof_asset_id_file_assets_id_fk" FOREIGN KEY ("pay_proof_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "driver_refund_requests_driver_index" ON "driver_refund_requests" USING btree ("driver_id","submitted_at");--> statement-breakpoint
CREATE INDEX "driver_refund_requests_status_index" ON "driver_refund_requests" USING btree ("status","submitted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "driver_refund_requests_one_pending" ON "driver_refund_requests" USING btree ("driver_id") WHERE "driver_refund_requests"."status" = 'SUBMITTED';--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_source_valid" CHECK ("account_transactions"."source" in ('OPENING_BALANCE', 'DRIVER_DEPOSIT', 'OPERATING_EXPENSE', 'OPERATING_EXPENSE_REVERSAL', 'CLAIM_RECEIVED', 'CLAIM_PAYOUT', 'DRIVER_REFUND', 'MANUAL'));--> statement-breakpoint
ALTER TABLE "driver_balance_entries" ADD CONSTRAINT "driver_balance_type_valid" CHECK ("driver_balance_entries"."entry_type" in ('ORDER_COMMISSION', 'DAILY_DUES', 'DAILY_PENALTY', 'DAILY_BPJSTK', 'DAILY_REWARD', 'WEEKLY_ABSENCE_PENALTY', 'DEPOSIT', 'ADJUSTMENT', 'BALANCE_REFUND'));