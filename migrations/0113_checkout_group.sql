-- Keranjang multi toko (Cak Ed, 7 Des 2026): orders of one checkout share a group id; seq 0 is the main order.
ALTER TABLE "orders" ADD COLUMN "checkout_group_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "checkout_seq" integer;--> statement-breakpoint
CREATE INDEX "orders_checkout_group_index" ON "orders" USING btree ("checkout_group_id") WHERE "orders"."checkout_group_id" is not null;
