CREATE TABLE "staff_bpjstk_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"period_month" text NOT NULL,
	"amount" integer NOT NULL,
	"employee_share" integer DEFAULT 0 NOT NULL,
	"paid_on" text NOT NULL,
	"expense_id" uuid,
	"created_by" uuid,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "staff_bpjstk_amount_valid" CHECK ("staff_bpjstk_payments"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD COLUMN "commission_base" integer;--> statement-breakpoint
ALTER TABLE "payroll_slips" ADD COLUMN "bpjstk_deduction" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "base_salary" integer DEFAULT 700000 NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "incentive_bps" integer DEFAULT 300 NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "bpjstk_monthly" integer DEFAULT 28400 NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "bpjstk_company_bps" integer DEFAULT 6000 NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_bpjstk_payments" ADD CONSTRAINT "staff_bpjstk_payments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_bpjstk_payments" ADD CONSTRAINT "staff_bpjstk_payments_expense_id_operating_expenses_id_fk" FOREIGN KEY ("expense_id") REFERENCES "public"."operating_expenses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_bpjstk_payments" ADD CONSTRAINT "staff_bpjstk_payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_bpjstk_payments" ADD CONSTRAINT "staff_bpjstk_payments_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "staff_bpjstk_user_period_active_unique" ON "staff_bpjstk_payments" USING btree ("user_id","period_month") WHERE "staff_bpjstk_payments"."voided_at" is null;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_hrd_pay_valid" CHECK ("staff_profiles"."base_salary" >= 0 and "staff_profiles"."incentive_bps" between 0 and 10000 and "staff_profiles"."bpjstk_monthly" >= 0 and "staff_profiles"."bpjstk_company_bps" between 0 and 10000);