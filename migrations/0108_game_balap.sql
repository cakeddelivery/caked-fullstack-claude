-- Game Balap Motor (Cak Ed, 30 Nov 2026): pemain, skor, pembelian Garasi, dan hadiah juara bulanan.
-- Hadiah juara memakai tabel rewards yang sudah ada (potongan ongkir pesanan berikutnya), lewat aturan khusus GAME_PRIZE.
CREATE TABLE "game_players" (
	"customer_id" uuid PRIMARY KEY NOT NULL,
	"starter_granted" boolean DEFAULT true NOT NULL,
	"upgrades" jsonb DEFAULT '{"shield":0,"magnet":0,"gold":0,"slow":0}'::jsonb NOT NULL,
	"skin" text DEFAULT 'yellow' NOT NULL,
	"owned_skins" jsonb DEFAULT '["yellow"]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"month" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'STARTED' NOT NULL,
	"score" integer DEFAULT 0 NOT NULL,
	"distance" integer DEFAULT 0 NOT NULL,
	"coins" integer DEFAULT 0 NOT NULL,
	"level" integer DEFAULT 1 NOT NULL,
	"duration_ms" integer,
	"flagged" boolean DEFAULT false NOT NULL,
	"flag_reason" text,
	"disqualified_by" uuid,
	"disqualified_at" timestamp with time zone,
	"disqualify_reason" text,
	CONSTRAINT "game_runs_status_valid" CHECK ("game_runs"."status" in ('STARTED', 'FINISHED', 'DISQUALIFIED')),
	CONSTRAINT "game_runs_values_valid" CHECK ("game_runs"."score" >= 0 and "game_runs"."distance" >= 0 and "game_runs"."coins" >= 0 and "game_runs"."level" >= 1)
);
--> statement-breakpoint
CREATE TABLE "game_purchases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"item_key" text NOT NULL,
	"level" integer,
	"cost" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_purchases_kind_valid" CHECK ("game_purchases"."kind" in ('UPGRADE', 'SKIN')),
	CONSTRAINT "game_purchases_cost_valid" CHECK ("game_purchases"."cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "game_prizes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"month" text NOT NULL,
	"rank" integer NOT NULL,
	"customer_id" uuid NOT NULL,
	"run_id" uuid,
	"score" integer NOT NULL,
	"amount" integer NOT NULL,
	"reward_id" uuid,
	"status" text DEFAULT 'AWARDED' NOT NULL,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_prizes_status_valid" CHECK ("game_prizes"."status" in ('AWARDED', 'CANCELLED')),
	CONSTRAINT "game_prizes_rank_valid" CHECK ("game_prizes"."rank" between 1 and 3)
);
--> statement-breakpoint
ALTER TABLE "game_players" ADD CONSTRAINT "game_players_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_runs" ADD CONSTRAINT "game_runs_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_runs" ADD CONSTRAINT "game_runs_disqualified_by_users_id_fk" FOREIGN KEY ("disqualified_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_purchases" ADD CONSTRAINT "game_purchases_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_prizes" ADD CONSTRAINT "game_prizes_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_prizes" ADD CONSTRAINT "game_prizes_run_id_game_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."game_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_prizes" ADD CONSTRAINT "game_prizes_reward_id_rewards_id_fk" FOREIGN KEY ("reward_id") REFERENCES "public"."rewards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_runs_month_score_index" ON "game_runs" USING btree ("month","status","score");--> statement-breakpoint
CREATE INDEX "game_runs_customer_month_index" ON "game_runs" USING btree ("customer_id","month");--> statement-breakpoint
CREATE INDEX "game_purchases_customer_index" ON "game_purchases" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "game_prizes_month_rank_unique" ON "game_prizes" USING btree ("month","rank");--> statement-breakpoint
INSERT INTO "reward_rules" ("code", "name", "min_orders", "window_days", "reward_percent", "round_to", "status", "created_at", "updated_at")
SELECT 'GAME_PRIZE', 'Hadiah Juara Game Balap Motor', 1, 30, 0, 1000, 'INACTIVE', now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "reward_rules" WHERE "code" = 'GAME_PRIZE');
