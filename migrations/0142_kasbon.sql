-- Kasbon karyawan (Admin OPS dan HRD) dan kasbon driver (Cak Ed, 23 Des 2026).
CREATE TABLE "driver_kasbon_access" (
	"driver_id" uuid PRIMARY KEY NOT NULL,
	"mode" text NOT NULL,
	"note" text,
	"set_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "driver_kasbon_access_mode_valid" CHECK ("driver_kasbon_access"."mode" in ('ALLOW', 'BLOCK'))
);
--> statement-breakpoint
CREATE TABLE "driver_kasbons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kasbon_number" text NOT NULL,
	"driver_id" uuid NOT NULL,
	"requested_amount" integer NOT NULL,
	"amount" integer DEFAULT 0 NOT NULL,
	"reason" text NOT NULL,
	"method" text NOT NULL,
	"installment_amount" integer DEFAULT 0 NOT NULL,
	"due_date" text,
	"status" text DEFAULT 'REQUESTED' NOT NULL,
	"repaid_amount" integer DEFAULT 0 NOT NULL,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"verify_note" text,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"proof_asset_id" uuid,
	"disbursed_date" text,
	"paid_off_date" text,
	"was_late" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "driver_kasbons_kasbon_number_unique" UNIQUE("kasbon_number"),
	CONSTRAINT "driver_kasbons_status_valid" CHECK ("driver_kasbons"."status" in ('REQUESTED', 'VERIFIED', 'ACTIVE', 'PAID', 'REJECTED', 'CANCELLED')),
	CONSTRAINT "driver_kasbons_method_valid" CHECK ("driver_kasbons"."method" in ('DAILY', 'WEEKLY')),
	CONSTRAINT "driver_kasbons_amount_valid" CHECK ("driver_kasbons"."requested_amount" > 0 and "driver_kasbons"."amount" >= 0 and "driver_kasbons"."repaid_amount" >= 0 and "driver_kasbons"."repaid_amount" <= "driver_kasbons"."amount")
);
--> statement-breakpoint
CREATE TABLE "staff_kasbon_repayments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kasbon_id" uuid NOT NULL,
	"payroll_slip_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	"voided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_kasbon_repayments_amount_valid" CHECK ("staff_kasbon_repayments"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "staff_kasbons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kasbon_number" text NOT NULL,
	"user_id" uuid NOT NULL,
	"period_month" text NOT NULL,
	"amount" integer NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'REQUESTED' NOT NULL,
	"repaid_amount" integer DEFAULT 0 NOT NULL,
	"due_date" text NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"proof_asset_id" uuid,
	"paid_off_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "staff_kasbons_kasbon_number_unique" UNIQUE("kasbon_number"),
	CONSTRAINT "staff_kasbons_status_valid" CHECK ("staff_kasbons"."status" in ('REQUESTED', 'ACTIVE', 'PAID', 'REJECTED', 'CANCELLED')),
	CONSTRAINT "staff_kasbons_amount_valid" CHECK ("staff_kasbons"."amount" > 0 and "staff_kasbons"."repaid_amount" >= 0 and "staff_kasbons"."repaid_amount" <= "staff_kasbons"."amount")
);
--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD COLUMN "kasbon_deduction" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "driver_kasbon_access" ADD CONSTRAINT "driver_kasbon_access_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "driver_kasbon_access" ADD CONSTRAINT "driver_kasbon_access_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "driver_kasbons" ADD CONSTRAINT "driver_kasbons_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "driver_kasbons" ADD CONSTRAINT "driver_kasbons_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "driver_kasbons" ADD CONSTRAINT "driver_kasbons_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "driver_kasbons" ADD CONSTRAINT "driver_kasbons_proof_asset_id_file_assets_id_fk" FOREIGN KEY ("proof_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "staff_kasbon_repayments" ADD CONSTRAINT "staff_kasbon_repayments_kasbon_id_staff_kasbons_id_fk" FOREIGN KEY ("kasbon_id") REFERENCES "public"."staff_kasbons"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "staff_kasbon_repayments" ADD CONSTRAINT "staff_kasbon_repayments_payroll_slip_id_payroll_slips_id_fk" FOREIGN KEY ("payroll_slip_id") REFERENCES "public"."payroll_slips"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "staff_kasbons" ADD CONSTRAINT "staff_kasbons_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "staff_kasbons" ADD CONSTRAINT "staff_kasbons_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "staff_kasbons" ADD CONSTRAINT "staff_kasbons_proof_asset_id_file_assets_id_fk" FOREIGN KEY ("proof_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "driver_kasbons_driver_index" ON "driver_kasbons" USING btree ("driver_id","created_at");
--> statement-breakpoint
CREATE INDEX "driver_kasbons_status_index" ON "driver_kasbons" USING btree ("status");
--> statement-breakpoint
CREATE UNIQUE INDEX "driver_kasbons_one_open" ON "driver_kasbons" USING btree ("driver_id") WHERE "driver_kasbons"."status" in ('REQUESTED', 'VERIFIED', 'ACTIVE');
--> statement-breakpoint
CREATE INDEX "staff_kasbon_repayments_slip_index" ON "staff_kasbon_repayments" USING btree ("payroll_slip_id");
--> statement-breakpoint
CREATE INDEX "staff_kasbons_user_index" ON "staff_kasbons" USING btree ("user_id","period_month");
--> statement-breakpoint
CREATE INDEX "staff_kasbons_status_index" ON "staff_kasbons" USING btree ("status");
--> statement-breakpoint
CREATE UNIQUE INDEX "staff_kasbons_one_request" ON "staff_kasbons" USING btree ("user_id") WHERE "staff_kasbons"."status" = 'REQUESTED';
--> statement-breakpoint
ALTER TABLE "driver_balance_entries" DROP CONSTRAINT "driver_balance_type_valid";
--> statement-breakpoint
ALTER TABLE "driver_balance_entries" ADD CONSTRAINT "driver_balance_type_valid" CHECK ("entry_type" in ('ORDER_COMMISSION', 'DAILY_DUES', 'DAILY_PENALTY', 'DAILY_BPJSTK', 'DAILY_REWARD', 'WEEKLY_ABSENCE_PENALTY', 'DEPOSIT', 'ADJUSTMENT', 'BALANCE_REFUND', 'COLLECTOR_FEE', 'MONTHLY_REWARD', 'PROMO_REIMBURSEMENT', 'KASBON_PAYMENT'));
--> statement-breakpoint
ALTER TABLE "account_transactions" DROP CONSTRAINT IF EXISTS "account_transactions_source_valid";
--> statement-breakpoint
ALTER TABLE "account_transactions" ADD CONSTRAINT "account_transactions_source_valid" CHECK ("source" in ('OPENING_BALANCE', 'DRIVER_DEPOSIT', 'OPERATING_EXPENSE', 'OPERATING_EXPENSE_REVERSAL', 'CLAIM_RECEIVED', 'CLAIM_PAYOUT', 'DRIVER_REFUND', 'MANUAL', 'OTHER_INCOME', 'OTHER_INCOME_REVERSAL', 'STAFF_KASBON', 'DRIVER_KASBON'));
