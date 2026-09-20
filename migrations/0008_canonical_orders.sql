CREATE TABLE "cancel_reasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"fee_percent" integer DEFAULT 0 NOT NULL,
	"allowed_actors" text DEFAULT 'CUSTOMER,DRIVER,ADMIN' NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "cancel_reasons_code_unique" UNIQUE("code"),
	CONSTRAINT "cancel_reasons_fee_valid" CHECK ("cancel_reasons"."fee_percent" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "driver_progress_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"driver_id" uuid NOT NULL,
	"progress_type" text NOT NULL,
	"latitude" numeric(9, 6),
	"longitude" numeric(9, 6),
	"accuracy_m" integer,
	"evidence_asset_id" uuid,
	"source" text DEFAULT 'DRIVER' NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoice_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"amount" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "invoice_items_kind_valid" CHECK ("invoice_items"."kind" in ('DELIVERY_FEE', 'ADDITIONAL_CHARGE', 'DISCOUNT', 'CANCELLATION_FEE', 'PRODUCT'))
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"invoice_number" text NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"total_amount" integer NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finalized_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "invoices_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "invoices_invoice_number_unique" UNIQUE("invoice_number"),
	CONSTRAINT "invoices_status_valid" CHECK ("invoices"."status" in ('DRAFT', 'FINAL', 'VOID'))
);
--> statement-breakpoint
CREATE TABLE "order_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"driver_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "order_assignments_mode_valid" CHECK ("order_assignments"."mode" in ('SELF_INPUT', 'DIRECT_ASSIGN', 'OFFER_ACCEPTED')),
	CONSTRAINT "order_assignments_status_valid" CHECK ("order_assignments"."status" in ('ACTIVE', 'ENDED'))
);
--> statement-breakpoint
CREATE TABLE "order_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"from_status" text,
	"to_status" text,
	"actor_type" text NOT NULL,
	"actor_id" uuid,
	"source" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL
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
	"order_code" text NOT NULL,
	"service_type_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"source" text NOT NULL,
	"status" text NOT NULL,
	"state_version" integer DEFAULT 1 NOT NULL,
	"payment_method" text NOT NULL,
	"payment_status" text DEFAULT 'PENDING' NOT NULL,
	"assigned_driver_id" uuid,
	"customer_name_snapshot" text NOT NULL,
	"customer_whatsapp_snapshot" text NOT NULL,
	"pickup_snapshot" jsonb NOT NULL,
	"destination_snapshot" jsonb NOT NULL,
	"item_description" text,
	"notes" text,
	"subtotal_amount" integer DEFAULT 0 NOT NULL,
	"delivery_fee_amount" integer NOT NULL,
	"additional_charge_amount" integer DEFAULT 0 NOT NULL,
	"promo_discount_amount" integer DEFAULT 0 NOT NULL,
	"reward_discount_amount" integer DEFAULT 0 NOT NULL,
	"total_amount" integer NOT NULL,
	"currency" text DEFAULT 'IDR' NOT NULL,
	"commission_percent" numeric(5, 2) NOT NULL,
	"commission_amount" integer NOT NULL,
	"pricing_snapshot" jsonb NOT NULL,
	"cancellation_reason_code" text,
	"cancellation_note" text,
	"cancelled_by_type" text,
	"cancellation_fee_amount" integer DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "orders_order_code_unique" UNIQUE("order_code"),
	CONSTRAINT "orders_status_valid" CHECK ("orders"."status" in ('WAITING_ADMIN', 'WAITING_DRIVER', 'ACCEPTED', 'ASSIGNED', 'GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED', 'CANCELLED', 'FAILED')),
	CONSTRAINT "orders_source_valid" CHECK ("orders"."source" in ('CUSTOMER_PORTAL', 'ADMIN_INPUT', 'DRIVER_SELF_INPUT', 'WHATSAPP_DRAFT')),
	CONSTRAINT "orders_payment_method_valid" CHECK ("orders"."payment_method" in ('CASH_COD', 'BANK_TRANSFER', 'QRIS')),
	CONSTRAINT "orders_payment_status_valid" CHECK ("orders"."payment_status" in ('PENDING', 'INSTRUCTION_SENT', 'SUBMITTED', 'VERIFIED', 'FAILED', 'REFUNDED')),
	CONSTRAINT "orders_amounts_valid" CHECK ("orders"."delivery_fee_amount" >= 0 and "orders"."additional_charge_amount" >= 0 and "orders"."subtotal_amount" >= 0 and "orders"."promo_discount_amount" >= 0 and "orders"."reward_discount_amount" >= 0 and "orders"."total_amount" >= 0 and "orders"."commission_amount" >= 0 and "orders"."cancellation_fee_amount" >= 0),
	CONSTRAINT "orders_total_consistent" CHECK ("orders"."total_amount" = "orders"."subtotal_amount" + "orders"."delivery_fee_amount" + "orders"."additional_charge_amount" - "orders"."promo_discount_amount" - "orders"."reward_discount_amount")
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"method" text NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"amount" integer NOT NULL,
	"proof_asset_id" uuid,
	"claim_status" text DEFAULT 'NOT_APPLICABLE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "payments_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "payments_method_valid" CHECK ("payments"."method" in ('CASH_COD', 'BANK_TRANSFER', 'QRIS')),
	CONSTRAINT "payments_status_valid" CHECK ("payments"."status" in ('PENDING', 'INSTRUCTION_SENT', 'SUBMITTED', 'VERIFIED', 'FAILED', 'REFUNDED')),
	CONSTRAINT "payments_claim_valid" CHECK ("payments"."claim_status" in ('NOT_APPLICABLE', 'NOT_CLAIMED', 'SUBMITTED', 'PAID_OUT'))
);
--> statement-breakpoint
ALTER TABLE "driver_progress_snapshots" ADD CONSTRAINT "driver_progress_snapshots_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_progress_snapshots" ADD CONSTRAINT "driver_progress_snapshots_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_progress_snapshots" ADD CONSTRAINT "driver_progress_snapshots_evidence_asset_id_file_assets_id_fk" FOREIGN KEY ("evidence_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_assignments" ADD CONSTRAINT "order_assignments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_assignments" ADD CONSTRAINT "order_assignments_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_portal_links" ADD CONSTRAINT "order_portal_links_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_service_type_id_service_types_id_fk" FOREIGN KEY ("service_type_id") REFERENCES "public"."service_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_area_id_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."areas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_assigned_driver_id_drivers_id_fk" FOREIGN KEY ("assigned_driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_proof_asset_id_file_assets_id_fk" FOREIGN KEY ("proof_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "driver_progress_order_index" ON "driver_progress_snapshots" USING btree ("order_id","progress_type","recorded_at");--> statement-breakpoint
CREATE INDEX "invoice_items_invoice_index" ON "invoice_items" USING btree ("invoice_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "order_assignments_one_active" ON "order_assignments" USING btree ("order_id") WHERE "order_assignments"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "order_assignments_driver_index" ON "order_assignments" USING btree ("driver_id","status");--> statement-breakpoint
CREATE INDEX "order_events_order_time_index" ON "order_events" USING btree ("order_id","occurred_at");--> statement-breakpoint
CREATE INDEX "order_portal_links_expiry_index" ON "order_portal_links" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "orders_status_created_index" ON "orders" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "orders_area_status_created_index" ON "orders" USING btree ("area_id","status","created_at");--> statement-breakpoint
CREATE INDEX "orders_driver_status_index" ON "orders" USING btree ("assigned_driver_id","status");--> statement-breakpoint
CREATE INDEX "orders_customer_created_index" ON "orders" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "payments_status_created_index" ON "payments" USING btree ("status","created_at");