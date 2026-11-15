CREATE TABLE "driver_monthly_rewards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"month" text NOT NULL,
	"category" text NOT NULL,
	"driver_id" uuid NOT NULL,
	"value" integer NOT NULL,
	"prize_amount" integer NOT NULL,
	"status" text DEFAULT 'PENDING_CLAIM' NOT NULL,
	"claim_method" text,
	"claim_expires_at" timestamp with time zone NOT NULL,
	"claimed_at" timestamp with time zone,
	"bank_name" text,
	"bank_account_number" text,
	"bank_account_name" text,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"transfer_reference" text,
	"reject_reason" text,
	"expense_id" uuid,
	"notified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "driver_monthly_reward_category_valid" CHECK ("driver_monthly_rewards"."category" in ('ORDERS', 'FEE')),
	CONSTRAINT "driver_monthly_reward_status_valid" CHECK ("driver_monthly_rewards"."status" in ('PENDING_CLAIM', 'CLAIMED', 'PAID', 'REJECTED', 'EXPIRED')),
	CONSTRAINT "driver_monthly_reward_method_valid" CHECK ("driver_monthly_rewards"."claim_method" is null or "driver_monthly_rewards"."claim_method" in ('SALDO', 'TRANSFER')),
	CONSTRAINT "driver_monthly_reward_prize_positive" CHECK ("driver_monthly_rewards"."prize_amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "driver_balance_entries" DROP CONSTRAINT "driver_balance_type_valid";--> statement-breakpoint
ALTER TABLE "driver_monthly_rewards" ADD CONSTRAINT "driver_monthly_rewards_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_monthly_rewards" ADD CONSTRAINT "driver_monthly_rewards_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "driver_monthly_reward_one_per_category" ON "driver_monthly_rewards" USING btree ("month","category");--> statement-breakpoint
CREATE INDEX "driver_monthly_reward_driver_index" ON "driver_monthly_rewards" USING btree ("driver_id","month");--> statement-breakpoint
ALTER TABLE "driver_balance_entries" ADD CONSTRAINT "driver_balance_type_valid" CHECK ("driver_balance_entries"."entry_type" in ('ORDER_COMMISSION', 'DAILY_DUES', 'DAILY_PENALTY', 'DAILY_BPJSTK', 'DAILY_REWARD', 'WEEKLY_ABSENCE_PENALTY', 'DEPOSIT', 'ADJUSTMENT', 'BALANCE_REFUND', 'COLLECTOR_FEE', 'MONTHLY_REWARD'));