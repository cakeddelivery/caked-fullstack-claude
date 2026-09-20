CREATE TABLE "daily_close_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_date" text NOT NULL,
	"status" text NOT NULL,
	"trigger" text NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"run_by" uuid,
	CONSTRAINT "daily_close_runs_business_date_unique" UNIQUE("business_date"),
	CONSTRAINT "daily_close_status_valid" CHECK ("daily_close_runs"."status" in ('RUNNING', 'COMPLETED', 'FAILED'))
);
--> statement-breakpoint
CREATE TABLE "driver_balance_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver_id" uuid NOT NULL,
	"entry_type" text NOT NULL,
	"amount" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"business_date" text NOT NULL,
	"order_id" uuid,
	"deposit_id" uuid,
	"description" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "driver_balance_type_valid" CHECK ("driver_balance_entries"."entry_type" in ('ORDER_COMMISSION', 'DAILY_DUES', 'DAILY_PENALTY', 'DAILY_BPJSTK', 'DAILY_REWARD', 'DEPOSIT', 'ADJUSTMENT')),
	CONSTRAINT "driver_balance_amount_nonzero" CHECK ("driver_balance_entries"."amount" <> 0)
);
--> statement-breakpoint
CREATE TABLE "driver_deposits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deposit_number" text NOT NULL,
	"driver_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	"deposit_date" text NOT NULL,
	"proof_asset_id" uuid,
	"status" text DEFAULT 'PENDING_REVIEW' NOT NULL,
	"note" text,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"ledger_entry_id" uuid,
	CONSTRAINT "driver_deposits_deposit_number_unique" UNIQUE("deposit_number"),
	CONSTRAINT "driver_deposits_status_valid" CHECK ("driver_deposits"."status" in ('PENDING_REVIEW', 'APPROVED', 'REJECTED')),
	CONSTRAINT "driver_deposits_amount_valid" CHECK ("driver_deposits"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "driver_fee_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"amount" integer DEFAULT 0 NOT NULL,
	"min_orders" integer,
	"min_delivery_total" integer,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "driver_fee_rules_code_unique" UNIQUE("code"),
	CONSTRAINT "driver_fee_rules_code_valid" CHECK ("driver_fee_rules"."code" in ('DAILY_DUES', 'DAILY_PENALTY', 'BPJSTK_DAILY')),
	CONSTRAINT "driver_fee_rules_status_valid" CHECK ("driver_fee_rules"."status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "driver_fee_rules_amount_valid" CHECK ("driver_fee_rules"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "driver_reward_levels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"min_orders" integer DEFAULT 0 NOT NULL,
	"min_delivery_total" integer DEFAULT 0 NOT NULL,
	"reward_percent" numeric(5, 2) NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "driver_reward_levels_percent_valid" CHECK ("driver_reward_levels"."reward_percent" between 0 and 100),
	CONSTRAINT "driver_reward_levels_status_valid" CHECK ("driver_reward_levels"."status" in ('ACTIVE', 'INACTIVE'))
);
--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "balance_amount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "daily_close_runs" ADD CONSTRAINT "daily_close_runs_run_by_users_id_fk" FOREIGN KEY ("run_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_balance_entries" ADD CONSTRAINT "driver_balance_entries_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_balance_entries" ADD CONSTRAINT "driver_balance_entries_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_balance_entries" ADD CONSTRAINT "driver_balance_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_deposits" ADD CONSTRAINT "driver_deposits_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_deposits" ADD CONSTRAINT "driver_deposits_proof_asset_id_file_assets_id_fk" FOREIGN KEY ("proof_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_deposits" ADD CONSTRAINT "driver_deposits_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_deposits" ADD CONSTRAINT "driver_deposits_ledger_entry_id_driver_balance_entries_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."driver_balance_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_fee_rules" ADD CONSTRAINT "driver_fee_rules_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "driver_balance_driver_time_index" ON "driver_balance_entries" USING btree ("driver_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "driver_balance_one_commission_per_order" ON "driver_balance_entries" USING btree ("order_id","entry_type") WHERE "driver_balance_entries"."order_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "driver_balance_one_daily_entry" ON "driver_balance_entries" USING btree ("driver_id","entry_type","business_date") WHERE "driver_balance_entries"."entry_type" in ('DAILY_DUES', 'DAILY_PENALTY', 'DAILY_BPJSTK', 'DAILY_REWARD');--> statement-breakpoint
CREATE INDEX "driver_deposits_driver_status_index" ON "driver_deposits" USING btree ("driver_id","status","deposit_date");--> statement-breakpoint
CREATE INDEX "driver_deposits_status_submitted_index" ON "driver_deposits" USING btree ("status","submitted_at");