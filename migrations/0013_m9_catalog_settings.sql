CREATE TABLE "app_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"product_id" uuid,
	"name_snapshot" text NOT NULL,
	"product_type" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price" integer NOT NULL,
	"subtotal" integer NOT NULL,
	CONSTRAINT "order_items_qty_valid" CHECK ("order_items"."quantity" > 0 and "order_items"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "outlets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"area_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_normalized" text NOT NULL,
	"service_family" text,
	"address" text NOT NULL,
	"latitude" numeric(9, 6),
	"longitude" numeric(9, 6),
	"maps_url" text,
	"region_name" text,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "outlets_status_valid" CHECK ("outlets"."status" in ('ACTIVE', 'INACTIVE'))
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_normalized" text NOT NULL,
	"product_type" text DEFAULT 'GOODS' NOT NULL,
	"category" text,
	"sku" text,
	"unit" text DEFAULT 'Pcs' NOT NULL,
	"price" integer NOT NULL,
	"description" text,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "products_status_valid" CHECK ("products"."status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "products_type_valid" CHECK ("products"."product_type" in ('FOOD', 'DRINK', 'GOODS', 'SERVICE')),
	CONSTRAINT "products_price_valid" CHECK ("products"."price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "rating_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"period_days" integer DEFAULT 30 NOT NULL,
	"weight_customer" integer DEFAULT 40 NOT NULL,
	"weight_performance" integer DEFAULT 35 NOT NULL,
	"weight_professional" integer DEFAULT 25 NOT NULL,
	"target_on_bid_days" integer DEFAULT 20 NOT NULL,
	"target_orders" integer DEFAULT 150 NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rating_config_values_valid" CHECK ("rating_configs"."period_days" between 7 and 365 and "rating_configs"."weight_customer" >= 0 and "rating_configs"."weight_performance" >= 0 and "rating_configs"."weight_professional" >= 0 and "rating_configs"."target_on_bid_days" >= 1 and "rating_configs"."target_orders" >= 1),
	CONSTRAINT "rating_config_status_valid" CHECK ("rating_configs"."status" in ('ACTIVE', 'INACTIVE'))
);
--> statement-breakpoint
ALTER TABLE "app_settings" ADD CONSTRAINT "app_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlets" ADD CONSTRAINT "outlets_area_id_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."areas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_items_order_index" ON "order_items" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "outlets_area_name_unique" ON "outlets" USING btree ("area_id","name_normalized") WHERE "outlets"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "outlets_area_status_index" ON "outlets" USING btree ("area_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "products_name_unique" ON "products" USING btree ("name_normalized") WHERE "products"."deleted_at" is null;