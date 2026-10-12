CREATE TABLE "account_reconciliations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"business_date" text NOT NULL,
	"ledger_balance" integer NOT NULL,
	"actual_balance" integer NOT NULL,
	"difference" integer NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_slips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slip_number" text NOT NULL,
	"user_id" uuid NOT NULL,
	"period_month" text NOT NULL,
	"attendance_days" integer NOT NULL,
	"daily_rate" integer NOT NULL,
	"base_amount" integer NOT NULL,
	"incentive_amount" integer DEFAULT 0 NOT NULL,
	"total_amount" integer NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"note" text,
	"expense_id" uuid,
	"pay_proof_asset_id" uuid,
	"paid_at" timestamp with time zone,
	"paid_by" uuid,
	"generated_by" uuid,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "payroll_slips_slip_number_unique" UNIQUE("slip_number"),
	CONSTRAINT "payroll_slips_status_valid" CHECK ("payroll_slips"."status" in ('DRAFT', 'PAID', 'VOID')),
	CONSTRAINT "payroll_slips_amounts_valid" CHECK ("payroll_slips"."attendance_days" >= 0 and "payroll_slips"."daily_rate" >= 0 and "payroll_slips"."base_amount" >= 0 and "payroll_slips"."incentive_amount" >= 0 and "payroll_slips"."total_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "staff_attendance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"attendance_type" text NOT NULL,
	"business_date" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_attendance_type_valid" CHECK ("staff_attendance"."attendance_type" in ('CHECK_IN', 'CHECK_OUT'))
);
--> statement-breakpoint
CREATE TABLE "staff_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"daily_rate" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "staff_profiles_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "staff_profiles_daily_rate_valid" CHECK ("staff_profiles"."daily_rate" >= 0)
);
--> statement-breakpoint
CREATE TABLE "staff_shift_complaints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shift_report_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"customer_id" uuid,
	"driver_id" uuid,
	"evidence_asset_id" uuid NOT NULL,
	"resolution_asset_id" uuid,
	"status" text DEFAULT 'PROSES' NOT NULL,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "staff_shift_complaints_status_valid" CHECK ("staff_shift_complaints"."status" in ('PROSES', 'CLEAR'))
);
--> statement-breakpoint
CREATE TABLE "staff_shift_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"business_date" text NOT NULL,
	"rejected_order_count" integer DEFAULT 0 NOT NULL,
	"pending_order_count" integer DEFAULT 0 NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_shift_reports_counts_valid" CHECK ("staff_shift_reports"."rejected_order_count" >= 0 and "staff_shift_reports"."pending_order_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "account_reconciliations" ADD CONSTRAINT "account_reconciliations_account_id_company_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."company_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_reconciliations" ADD CONSTRAINT "account_reconciliations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD CONSTRAINT "payroll_slips_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD CONSTRAINT "payroll_slips_expense_id_operating_expenses_id_fk" FOREIGN KEY ("expense_id") REFERENCES "public"."operating_expenses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD CONSTRAINT "payroll_slips_pay_proof_asset_id_file_assets_id_fk" FOREIGN KEY ("pay_proof_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD CONSTRAINT "payroll_slips_paid_by_users_id_fk" FOREIGN KEY ("paid_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD CONSTRAINT "payroll_slips_generated_by_users_id_fk" FOREIGN KEY ("generated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD CONSTRAINT "payroll_slips_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_shift_complaints" ADD CONSTRAINT "staff_shift_complaints_shift_report_id_staff_shift_reports_id_fk" FOREIGN KEY ("shift_report_id") REFERENCES "public"."staff_shift_reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_shift_complaints" ADD CONSTRAINT "staff_shift_complaints_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_shift_complaints" ADD CONSTRAINT "staff_shift_complaints_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_shift_complaints" ADD CONSTRAINT "staff_shift_complaints_evidence_asset_id_file_assets_id_fk" FOREIGN KEY ("evidence_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_shift_complaints" ADD CONSTRAINT "staff_shift_complaints_resolution_asset_id_file_assets_id_fk" FOREIGN KEY ("resolution_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_shift_complaints" ADD CONSTRAINT "staff_shift_complaints_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_shift_reports" ADD CONSTRAINT "staff_shift_reports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_reconciliations_account_index" ON "account_reconciliations" USING btree ("account_id","business_date");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_slips_user_period_active_unique" ON "payroll_slips" USING btree ("user_id","period_month") WHERE "payroll_slips"."status" != 'VOID';--> statement-breakpoint
CREATE INDEX "payroll_slips_status_index" ON "payroll_slips" USING btree ("status","period_month");--> statement-breakpoint
CREATE INDEX "staff_attendance_user_date_index" ON "staff_attendance" USING btree ("user_id","business_date");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_attendance_once_per_type_day" ON "staff_attendance" USING btree ("user_id","business_date","attendance_type");--> statement-breakpoint
CREATE INDEX "staff_shift_complaints_report_index" ON "staff_shift_complaints" USING btree ("shift_report_id");--> statement-breakpoint
CREATE INDEX "staff_shift_complaints_status_index" ON "staff_shift_complaints" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_shift_reports_once_per_day" ON "staff_shift_reports" USING btree ("user_id","business_date");--> statement-breakpoint
CREATE INDEX "staff_shift_reports_date_index" ON "staff_shift_reports" USING btree ("business_date");