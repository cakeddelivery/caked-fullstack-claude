CREATE TABLE "push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_type" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint"),
	CONSTRAINT "push_subscriptions_owner_type_valid" CHECK ("push_subscriptions"."owner_type" in ('USER', 'ORDER'))
);
--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD COLUMN "channel" text DEFAULT 'WHATSAPP' NOT NULL;--> statement-breakpoint
CREATE INDEX "push_subscriptions_owner_index" ON "push_subscriptions" USING btree ("owner_type","owner_id") WHERE "push_subscriptions"."revoked_at" is null;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_channel_valid" CHECK ("notification_outbox"."channel" in ('WHATSAPP', 'PUSH'));