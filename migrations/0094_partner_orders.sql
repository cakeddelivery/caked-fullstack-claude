CREATE TABLE "partner_drivers" (
	"partner_id" uuid NOT NULL,
	"driver_id" uuid NOT NULL,
	"is_coordinator" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_drivers_partner_id_driver_id_pk" PRIMARY KEY("partner_id","driver_id")
);
--> statement-breakpoint
CREATE TABLE "partner_order_stops" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"label" text NOT NULL,
	"result" text,
	"reported_at" timestamp with time zone,
	"latitude" numeric(9, 6),
	"longitude" numeric(9, 6),
	"accuracy_m" integer,
	"photo_asset_id" uuid,
	"note" text,
	CONSTRAINT "partner_order_stops_result_valid" CHECK ("partner_order_stops"."result" is null or "partner_order_stops"."result" in ('ADA', 'KOSONG'))
);
--> statement-breakpoint
CREATE TABLE "partner_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"driver_id" uuid NOT NULL,
	"invoice_code" text NOT NULL,
	"service_name" text NOT NULL,
	"stop_mode" text NOT NULL,
	"patient_fee" integer NOT NULL,
	"driver_fee" integer NOT NULL,
	"out_of_hours_charge" integer DEFAULT 0 NOT NULL,
	"waiting_charge" integer DEFAULT 0 NOT NULL,
	"waiting_started_at" timestamp with time zone,
	"waiting_ended_at" timestamp with time zone,
	"parking_amount" integer DEFAULT 0 NOT NULL,
	"commission_percent" numeric(5, 2) DEFAULT '0' NOT NULL,
	"commission_amount" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'ON_PROGRESS' NOT NULL,
	"business_date" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancel_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "partner_orders_invoice_code_unique" UNIQUE("invoice_code"),
	CONSTRAINT "partner_orders_status_valid" CHECK ("partner_orders"."status" in ('ON_PROGRESS', 'COMPLETED', 'CANCELLED'))
);
--> statement-breakpoint
CREATE TABLE "partner_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"patient_fee" integer DEFAULT 0 NOT NULL,
	"driver_fee" integer DEFAULT 0 NOT NULL,
	"out_of_hours_charge" integer DEFAULT 0 NOT NULL,
	"stops" jsonb,
	"stop_mode" text DEFAULT 'ARRIVAL' NOT NULL,
	"commission_percent" numeric(5, 2) DEFAULT '10' NOT NULL,
	"commission_free_monthly" integer DEFAULT 0 NOT NULL,
	"once_per_day" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "partner_services_stop_mode_valid" CHECK ("partner_services"."stop_mode" in ('ARRIVAL', 'ADA_KOSONG')),
	CONSTRAINT "partner_services_status_valid" CHECK ("partner_services"."status" in ('ACTIVE', 'INACTIVE')),
	CONSTRAINT "partner_services_fees_valid" CHECK ("partner_services"."patient_fee" >= 0 and "partner_services"."driver_fee" >= 0 and "partner_services"."out_of_hours_charge" >= 0)
);
--> statement-breakpoint
CREATE TABLE "partners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'PER_TUJUAN' NOT NULL,
	"invoice_prefix" text NOT NULL,
	"next_seq" integer DEFAULT 1 NOT NULL,
	"allow_parking" boolean DEFAULT true NOT NULL,
	"allow_waiting" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "partners_kind_valid" CHECK ("partners"."kind" in ('PER_TUJUAN', 'KUNJUNGAN')),
	CONSTRAINT "partners_status_valid" CHECK ("partners"."status" in ('ACTIVE', 'INACTIVE'))
);
--> statement-breakpoint
ALTER TABLE "partner_drivers" ADD CONSTRAINT "partner_drivers_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_drivers" ADD CONSTRAINT "partner_drivers_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_order_stops" ADD CONSTRAINT "partner_order_stops_order_id_partner_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."partner_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_order_stops" ADD CONSTRAINT "partner_order_stops_photo_asset_id_file_assets_id_fk" FOREIGN KEY ("photo_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_orders" ADD CONSTRAINT "partner_orders_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_orders" ADD CONSTRAINT "partner_orders_service_id_partner_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."partner_services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_orders" ADD CONSTRAINT "partner_orders_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_services" ADD CONSTRAINT "partner_services_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "partner_order_stops_seq_unique" ON "partner_order_stops" USING btree ("order_id","seq");--> statement-breakpoint
CREATE INDEX "partner_orders_partner_date_index" ON "partner_orders" USING btree ("partner_id","business_date");--> statement-breakpoint
CREATE INDEX "partner_orders_driver_status_index" ON "partner_orders" USING btree ("driver_id","status");--> statement-breakpoint
CREATE INDEX "partner_services_partner_index" ON "partner_services" USING btree ("partner_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "partners_code_active_unique" ON "partners" USING btree ("code") WHERE "partners"."deleted_at" is null;--> statement-breakpoint
-- Data awal mitra (dari lembar Layanan Cak Ed, 15 Nov 2026); admin dapat mengubahnya di Mitra > Rumah Sakit.
INSERT INTO "partners" ("code", "name", "kind", "invoice_prefix", "next_seq", "allow_parking", "allow_waiting", "sort_order") VALUES ('RSINU', 'RSI Nashrul Ummah', 'PER_TUJUAN', 'RSINU', 142, true, true, 1), ('RSIM', 'RS Intan Medika Blawi', 'PER_TUJUAN', 'RSIM', 1, true, true, 2), ('PRODIA', 'Prodia Laboratorium', 'KUNJUNGAN', 'PRODIA', 1, false, false, 3);--> statement-breakpoint
INSERT INTO "partner_services" ("partner_id", "name", "patient_fee", "driver_fee", "out_of_hours_charge", "commission_percent", "sort_order") SELECT p."id", v."name", v."patient_fee", v."driver_fee", v."out_of_hours_charge", 10, v."sort_order" FROM "partners" p JOIN (VALUES ('PMI LAMONGAN', 14000, 12000, 3000, 1), ('PMI GRESIK', 90000, 65000, 13000, 2), ('PMI SURABAYA', 185000, 125000, 26000, 3), ('PMI SIDOARJO', 175000, 125000, 34000, 4), ('PMI TUBAN', 240000, 175000, 26000, 5), ('PMI MOJOKERTO #1', 190000, 140000, 26000, 6), ('PMI MOJOKERTO #2', 170000, 140000, 26000, 7), ('PMI JOMBANG', 230000, 165000, 34000, 8), ('PMI BOJONEGORO', 240000, 175000, 34000, 9), ('LAB. RSUD', 14000, 12000, 3000, 10), ('LAB. RSML', 14000, 12000, 3000, 11)) AS v("name", "patient_fee", "driver_fee", "out_of_hours_charge", "sort_order") ON true WHERE p."code" = 'RSINU';--> statement-breakpoint
INSERT INTO "partner_services" ("partner_id", "name", "patient_fee", "driver_fee", "out_of_hours_charge", "commission_percent", "sort_order") SELECT p."id", v."name", v."patient_fee", v."driver_fee", v."out_of_hours_charge", 10, v."sort_order" FROM "partners" p JOIN (VALUES ('RSIM - LAMKOT', 25000, 22000, 8000, 1), ('RSIM - LAMKOT - RSIM', 45000, 40000, 8000, 2), ('LAMKOT - RSIM - LAMKOT', 35000, 31000, 8000, 3), ('RSIM - LAMKOT 1 - LAMKOT 2', 35000, 31000, 8000, 4), ('RSIM - LAMKOT 1 - LAMKOT 2 - RSIM', 55000, 49000, 8000, 5), ('RSIM - LAMKOT 1 - LAMKOT 2 - LAMKOT 3', 45000, 40000, 8000, 6), ('RSIM - LAMKOT 1 - LAMKOT 2 - LAMKOT 3 - RSIM', 65000, 58000, 8000, 7), ('RSIM - LAMKOT 1 - LAMKOT 2 - LAMKOT 3 - LAMKOT 4', 55000, 49000, 8000, 8), ('RSIM - LAMKOT 1 - LAMKOT 2 - LAMKOT 3 - LAMKOT 4 - RSIM', 75000, 67000, 8000, 9), ('PMI LAMONGAN', 45000, 40000, 8000, 10), ('PMI GRESIK', 110000, 90000, 14000, 11), ('PMI SURABAYA', 170000, 145000, 22000, 12), ('PMI SIDOARJO', 200000, 190000, 30000, 13), ('PMI TUBAN', 170000, 160000, 26000, 14), ('PMI MOJOKERTO #1', 155000, 145000, 22000, 15), ('PMI MOJOKERTO #2', 165000, 155000, 26000, 16), ('PMI JOMBANG', 200000, 190000, 30000, 17), ('PMI BOJONEGORO', 190000, 180000, 30000, 18), ('RSIM - LAMKOT - GLAGAH', 50000, 44000, 8000, 19), ('RSIM - LAMKOT - RSIM - GLAGAH', 70000, 62000, 8000, 20), ('LAMKOT - RSIM - LAMKOT - GLAGAH', 60000, 53000, 8000, 21), ('RSIM - LAMKOT 1 - LAMKOT 2 - GLAGAH', 60000, 53000, 8000, 22), ('RSIM - LAMKOT 1 - LAMKOT 2 - RSIM - GLAGAH', 80000, 75000, 8000, 23), ('GLAGAH - RSIM', 45000, 40000, 8000, 24), ('GLAGAH - RSIM - GLAGAH', 65000, 60000, 8000, 25), ('RSIM - GLAGAH', 45000, 40000, 8000, 26), ('RSIM - GLAGAH - RSIM', 60000, 55000, 8000, 27)) AS v("name", "patient_fee", "driver_fee", "out_of_hours_charge", "sort_order") ON true WHERE p."code" = 'RSIM';--> statement-breakpoint
INSERT INTO "partner_services" ("partner_id", "name", "patient_fee", "driver_fee", "stops", "stop_mode", "commission_percent", "commission_free_monthly", "once_per_day", "sort_order") SELECT p."id", 'Kunjungan 3 RS', 0, 0, '["ARSY","SUYUDI","RSIM"]'::jsonb, 'ADA_KOSONG', 0, 0, true, 1 FROM "partners" p WHERE p."code" = 'PRODIA';--> statement-breakpoint
INSERT INTO "partner_services" ("partner_id", "name", "patient_fee", "driver_fee", "stops", "stop_mode", "commission_percent", "commission_free_monthly", "sort_order") SELECT p."id", 'Prodia Surabaya', 100000, 100000, '["Berangkat dari Lamongan","Tiba di Prodia Surabaya","Kembali ke Lamongan"]'::jsonb, 'ARRIVAL', 10, 2, 2 FROM "partners" p WHERE p."code" = 'PRODIA';
