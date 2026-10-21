DROP INDEX "driver_balance_one_commission_per_order";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "boncengan_driver_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "boncengan_main_percent" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_boncengan_driver_id_drivers_id_fk" FOREIGN KEY ("boncengan_driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_boncengan_driver_index" ON "orders" USING btree ("boncengan_driver_id") WHERE "orders"."boncengan_driver_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "driver_balance_one_commission_per_order" ON "driver_balance_entries" USING btree ("order_id","entry_type","driver_id") WHERE "driver_balance_entries"."order_id" is not null;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_boncengan_valid" CHECK ("orders"."boncengan_driver_id" is null or ("orders"."boncengan_main_percent" between 1 and 99 and "orders"."boncengan_driver_id" <> "orders"."assigned_driver_id"));