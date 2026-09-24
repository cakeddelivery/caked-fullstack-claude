CREATE TABLE "account_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"amount" integer NOT NULL,
	"source" text NOT NULL,
	"reference_id" uuid,
	"business_date" text NOT NULL,
	"description" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_transactions_direction_valid" CHECK ("account_transactions"."direction" in ('IN', 'OUT')),
	CONSTRAINT "account_transactions_amount_valid" CHECK ("account_transactions"."amount" > 0),
	CONSTRAINT "account_transactions_source_valid" CHECK ("account_transactions"."source" in ('OPENING_BALANCE', 'DRIVER_DEPOSIT', 'OPERATING_EXPENSE', 'OPERATING_EXPENSE_REVERSAL', 'CLAIM_RECEIVED', 'CLAIM_PAYOUT', 'MANUAL'))
);
--> statement-breakpoint
CREATE TABLE "company_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"bank_name" text,
	"account_number" text,
	"opening_balance" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "company_accounts_type_valid" CHECK ("company_accounts"."type" in ('SALDO', 'PASS_THROUGH')),
	CONSTRAINT "company_accounts_status_valid" CHECK ("company_accounts"."status" in ('ACTIVE', 'INACTIVE'))
);
--> statement-breakpoint
ALTER TABLE "driver_fee_rules" ADD COLUMN "monthly_cap" integer;--> statement-breakpoint
ALTER TABLE "transfer_claims" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_account_id_company_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."company_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_transactions_account_index" ON "account_transactions" USING btree ("account_id","business_date");--> statement-breakpoint
ALTER TABLE "transfer_claims" ADD CONSTRAINT "transfer_claims_account_id_company_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."company_accounts"("id") ON DELETE no action ON UPDATE no action;