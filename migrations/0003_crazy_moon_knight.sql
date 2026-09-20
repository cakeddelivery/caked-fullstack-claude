CREATE TABLE "driver_settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"order_id" uuid NOT NULL,
	"driver_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"proof_reference" text,
	"notes" text,
	CONSTRAINT "driver_settlements_number_unique" UNIQUE("number"),
	CONSTRAINT "driver_settlements_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "driver_settlements_amount_valid" CHECK ("driver_settlements"."amount" >= 0),
	CONSTRAINT "driver_settlements_status_valid" CHECK ("driver_settlements"."status" in ('PENDING', 'PAID'))
);
--> statement-breakpoint
CREATE TABLE "free_shipping_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"customer_whatsapp" text NOT NULL,
	"discount_amount" integer NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "free_shipping_claims_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "free_shipping_claims_invoice_id_unique" UNIQUE("invoice_id"),
	CONSTRAINT "free_shipping_claims_customer_whatsapp_unique" UNIQUE("customer_whatsapp"),
	CONSTRAINT "free_shipping_discount_positive" CHECK ("free_shipping_claims"."discount_amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"number" text NOT NULL,
	"status" text DEFAULT 'ISSUED' NOT NULL,
	"subtotal" integer NOT NULL,
	"free_shipping_discount" integer DEFAULT 0 NOT NULL,
	"total_amount" integer NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "invoices_number_unique" UNIQUE("number"),
	CONSTRAINT "invoices_status_valid" CHECK ("invoices"."status" in ('ISSUED', 'SETTLED')),
	CONSTRAINT "invoices_amounts_valid" CHECK ("invoices"."subtotal" >= 0 and "invoices"."free_shipping_discount" >= 0 and "invoices"."free_shipping_discount" <= "invoices"."subtotal" and "invoices"."total_amount" = "invoices"."subtotal" - "invoices"."free_shipping_discount")
);
--> statement-breakpoint
CREATE TABLE "order_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_portal_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_portal_links_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "order_portal_links_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"driver_id" uuid NOT NULL,
	"customer_name" text NOT NULL,
	"customer_whatsapp" text NOT NULL,
	"pickup_address" text NOT NULL,
	"delivery_address" text NOT NULL,
	"item_description" text NOT NULL,
	"status" text DEFAULT 'WAITING_PICKUP' NOT NULL,
	"delivery_fee" integer NOT NULL,
	"service_fee" integer DEFAULT 0 NOT NULL,
	"free_shipping_discount" integer DEFAULT 0 NOT NULL,
	"total_amount" integer NOT NULL,
	"off_bid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "orders_code_unique" UNIQUE("code"),
	CONSTRAINT "orders_status_valid" CHECK ("orders"."status" in ('WAITING_PICKUP', 'PICKED_UP', 'IN_DELIVERY', 'DELIVERED', 'OFF_BID')),
	CONSTRAINT "orders_amounts_valid" CHECK ("orders"."delivery_fee" >= 0 and "orders"."service_fee" >= 0 and "orders"."free_shipping_discount" >= 0 and "orders"."free_shipping_discount" <= "orders"."delivery_fee" and "orders"."total_amount" = "orders"."delivery_fee" + "orders"."service_fee" - "orders"."free_shipping_discount")
);
--> statement-breakpoint
ALTER TABLE "driver_settlements" ADD CONSTRAINT "driver_settlements_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_settlements" ADD CONSTRAINT "driver_settlements_driver_id_users_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_settlements" ADD CONSTRAINT "driver_settlements_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_shipping_claims" ADD CONSTRAINT "free_shipping_claims_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_shipping_claims" ADD CONSTRAINT "free_shipping_claims_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_portal_links" ADD CONSTRAINT "order_portal_links_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_driver_id_users_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "driver_settlements_driver_generated_index" ON "driver_settlements" USING btree ("driver_id","generated_at");--> statement-breakpoint
CREATE INDEX "driver_settlements_status_generated_index" ON "driver_settlements" USING btree ("status","generated_at");--> statement-breakpoint
CREATE INDEX "order_events_order_created_index" ON "order_events" USING btree ("order_id","created_at");--> statement-breakpoint
CREATE INDEX "order_portal_links_expiry_index" ON "order_portal_links" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "orders_driver_created_index" ON "orders" USING btree ("driver_id","created_at");--> statement-breakpoint
CREATE INDEX "orders_status_created_index" ON "orders" USING btree ("status","created_at");