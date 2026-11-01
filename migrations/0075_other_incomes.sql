CREATE TABLE IF NOT EXISTS "other_incomes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"amount" integer NOT NULL,
	"income_date" text NOT NULL,
	"description" text,
	"created_by" uuid,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "other_incomes_amount_valid" CHECK ("other_incomes"."amount" > 0),
	CONSTRAINT "other_incomes_kind_valid" CHECK ("other_incomes"."kind" in ('MODAL', 'BUNGA_BANK', 'LAIN'))
);
--> statement-breakpoint
ALTER TABLE "account_transactions" DROP CONSTRAINT IF EXISTS "account_transactions_source_valid";--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "other_incomes" ADD CONSTRAINT "other_incomes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "other_incomes" ADD CONSTRAINT "other_incomes_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "other_incomes_date_index" ON "other_incomes" USING btree ("income_date");--> statement-breakpoint
ALTER TABLE "account_transactions" DROP CONSTRAINT IF EXISTS "account_transactions_source_valid";--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_source_valid" CHECK ("account_transactions"."source" in ('OPENING_BALANCE', 'DRIVER_DEPOSIT', 'OPERATING_EXPENSE', 'OPERATING_EXPENSE_REVERSAL', 'CLAIM_RECEIVED', 'CLAIM_PAYOUT', 'DRIVER_REFUND', 'MANUAL', 'OTHER_INCOME', 'OTHER_INCOME_REVERSAL'));