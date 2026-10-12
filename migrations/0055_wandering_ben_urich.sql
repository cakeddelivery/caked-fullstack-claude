CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "customers_name_trgm_index" ON "customers" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "customers_whatsapp_trgm_index" ON "customers" USING gin ("whatsapp_number" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "drivers_driver_code_trgm_index" ON "drivers" USING gin ("driver_code" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "merchant_branches_name_trgm_index" ON "merchant_branches" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "merchant_branches_address_trgm_index" ON "merchant_branches" USING gin ("address" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "merchants_name_trgm_index" ON "merchants" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "orders_order_code_trgm_index" ON "orders" USING gin ("order_code" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "orders_customer_name_trgm_index" ON "orders" USING gin ("customer_name_snapshot" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "orders_customer_whatsapp_trgm_index" ON "orders" USING gin ("customer_whatsapp_snapshot" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "outlets_name_trgm_index" ON "outlets" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "outlets_address_trgm_index" ON "outlets" USING gin ("address" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "products_name_trgm_index" ON "products" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "products_sku_trgm_index" ON "products" USING gin ("sku" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "setup_charges_region_name_trgm_index" ON "setup_charges" USING gin ("region_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "users_display_name_trgm_index" ON "users" USING gin ("display_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "users_whatsapp_trgm_index" ON "users" USING gin ("whatsapp_number" gin_trgm_ops);