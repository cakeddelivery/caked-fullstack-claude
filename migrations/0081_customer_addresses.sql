CREATE TABLE "customer_addresses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"slot" integer NOT NULL,
	"label" text NOT NULL,
	"address" text NOT NULL,
	"region_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "customer_addresses_slot_range" CHECK ("customer_addresses"."slot" between 1 and 3),
	CONSTRAINT "customer_addresses_label" CHECK ("customer_addresses"."label" in ('RUMAH', 'KANTOR', 'SEKOLAH', 'LAINNYA'))
);
--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "customer_addresses_slot_unique" ON "customer_addresses" USING btree ("customer_id","slot") WHERE "customer_addresses"."deleted_at" is null;