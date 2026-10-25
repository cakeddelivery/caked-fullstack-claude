CREATE TABLE "salary_withdrawals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"period_month" text NOT NULL,
	"amount" integer NOT NULL,
	"withdrawn_on" text NOT NULL,
	"note" text,
	"expense_id" uuid,
	"created_by" uuid,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "salary_withdrawals_amount_valid" CHECK ("salary_withdrawals"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "monthly_quota" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "salary_withdrawals" ADD CONSTRAINT "salary_withdrawals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_withdrawals" ADD CONSTRAINT "salary_withdrawals_expense_id_operating_expenses_id_fk" FOREIGN KEY ("expense_id") REFERENCES "public"."operating_expenses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_withdrawals" ADD CONSTRAINT "salary_withdrawals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_withdrawals" ADD CONSTRAINT "salary_withdrawals_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "salary_withdrawals_user_period_index" ON "salary_withdrawals" USING btree ("user_id","period_month");--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_monthly_quota_valid" CHECK ("staff_profiles"."monthly_quota" >= 0);