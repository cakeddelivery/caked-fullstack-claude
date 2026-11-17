ALTER TABLE "order_messages" DROP CONSTRAINT "order_messages_sender_type_valid";--> statement-breakpoint
ALTER TABLE "order_messages" ADD COLUMN "channel" text DEFAULT 'CUSTOMER' NOT NULL;--> statement-breakpoint
ALTER TABLE "order_messages" ADD CONSTRAINT "order_messages_channel_valid" CHECK ("order_messages"."channel" in ('CUSTOMER', 'MERCHANT'));--> statement-breakpoint
ALTER TABLE "order_messages" ADD CONSTRAINT "order_messages_sender_type_valid" CHECK ("order_messages"."sender_type" in ('DRIVER', 'CUSTOMER', 'MERCHANT'));