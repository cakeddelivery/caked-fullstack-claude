DROP INDEX "order_item_checks_order_unique";--> statement-breakpoint
ALTER TABLE "order_item_checks" ADD COLUMN "recipient_index" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "order_item_checks_order_recipient_unique" ON "order_item_checks" USING btree ("order_id","recipient_index");