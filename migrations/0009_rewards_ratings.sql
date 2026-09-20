CREATE TABLE "ratings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"rater_type" text NOT NULL,
	"rater_id" uuid NOT NULL,
	"score" integer NOT NULL,
	"review" text,
	"visibility" text DEFAULT 'VISIBLE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ratings_score_valid" CHECK ("ratings"."score" between 1 and 5),
	CONSTRAINT "ratings_subject_valid" CHECK ("ratings"."subject_type" in ('DRIVER', 'MERCHANT', 'CUSTOMER')),
	CONSTRAINT "ratings_rater_valid" CHECK ("ratings"."rater_type" in ('CUSTOMER', 'DRIVER')),
	CONSTRAINT "ratings_visibility_valid" CHECK ("ratings"."visibility" in ('VISIBLE', 'HIDDEN'))
);
--> statement-breakpoint
CREATE TABLE "reward_redemptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reward_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"discount_amount" integer NOT NULL,
	"status" text DEFAULT 'APPLIED' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	CONSTRAINT "reward_redemptions_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "reward_redemptions_status_valid" CHECK ("reward_redemptions"."status" in ('APPLIED', 'VOID')),
	CONSTRAINT "reward_redemptions_amount_valid" CHECK ("reward_redemptions"."discount_amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "reward_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"min_orders" integer DEFAULT 10 NOT NULL,
	"window_days" integer DEFAULT 90 NOT NULL,
	"reward_percent" numeric(5, 2) DEFAULT '10' NOT NULL,
	"round_to" integer DEFAULT 1000 NOT NULL,
	"validity_days" integer,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "reward_rules_code_unique" UNIQUE("code"),
	CONSTRAINT "reward_rules_status_valid" CHECK ("reward_rules"."status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "reward_rules_values_valid" CHECK ("reward_rules"."min_orders" >= 1 and "reward_rules"."window_days" >= 1 and "reward_rules"."reward_percent" between 0 and 100 and "reward_rules"."round_to" >= 1)
);
--> statement-breakpoint
CREATE TABLE "rewards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"rule_snapshot" jsonb NOT NULL,
	"amount" integer NOT NULL,
	"status" text DEFAULT 'AVAILABLE' NOT NULL,
	"earned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"claimed_at" timestamp with time zone,
	"source_order_id" uuid,
	CONSTRAINT "rewards_status_valid" CHECK ("rewards"."status" in ('AVAILABLE', 'CLAIMED', 'REDEEMED', 'EXPIRED')),
	CONSTRAINT "rewards_amount_valid" CHECK ("rewards"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_redemptions" ADD CONSTRAINT "reward_redemptions_reward_id_rewards_id_fk" FOREIGN KEY ("reward_id") REFERENCES "public"."rewards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_redemptions" ADD CONSTRAINT "reward_redemptions_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_redemptions" ADD CONSTRAINT "reward_redemptions_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rewards" ADD CONSTRAINT "rewards_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rewards" ADD CONSTRAINT "rewards_rule_id_reward_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."reward_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rewards" ADD CONSTRAINT "rewards_source_order_id_orders_id_fk" FOREIGN KEY ("source_order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ratings_one_per_order_subject" ON "ratings" USING btree ("order_id","subject_type","rater_type");--> statement-breakpoint
CREATE INDEX "ratings_subject_index" ON "ratings" USING btree ("subject_type","subject_id","created_at");--> statement-breakpoint
CREATE INDEX "rewards_customer_status_index" ON "rewards" USING btree ("customer_id","status","earned_at");--> statement-breakpoint
CREATE UNIQUE INDEX "rewards_one_per_source_order" ON "rewards" USING btree ("source_order_id");