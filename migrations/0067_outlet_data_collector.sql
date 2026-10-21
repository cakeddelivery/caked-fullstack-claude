CREATE TABLE "outlet_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"name" text NOT NULL,
	"service_family" text NOT NULL,
	"address" text NOT NULL,
	"latitude" numeric(9, 6) NOT NULL,
	"longitude" numeric(9, 6) NOT NULL,
	"whatsapp_number" text NOT NULL,
	"region_name" text NOT NULL,
	"front_photo_asset_id" uuid NOT NULL,
	"menu_photo_asset_id" uuid,
	"status" text DEFAULT 'SUBMITTED' NOT NULL,
	"fee_amount" integer DEFAULT 0 NOT NULL,
	"outlet_id" uuid,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outlet_submissions_status_valid" CHECK ("outlet_submissions"."status" in ('SUBMITTED', 'APPROVED', 'REJECTED')),
	CONSTRAINT "outlet_submissions_family_valid" CHECK ("outlet_submissions"."service_family" in ('FOOD', 'SHOP')),
	CONSTRAINT "outlet_submissions_fee_valid" CHECK ("outlet_submissions"."fee_amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "driver_balance_entries" DROP CONSTRAINT "driver_balance_type_valid";--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "data_collector" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "collector_fee_amount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "outlets" ADD COLUMN "whatsapp_number" text;--> statement-breakpoint
ALTER TABLE "outlet_submissions" ADD CONSTRAINT "outlet_submissions_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlet_submissions" ADD CONSTRAINT "outlet_submissions_area_id_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."areas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlet_submissions" ADD CONSTRAINT "outlet_submissions_front_photo_asset_id_file_assets_id_fk" FOREIGN KEY ("front_photo_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlet_submissions" ADD CONSTRAINT "outlet_submissions_menu_photo_asset_id_file_assets_id_fk" FOREIGN KEY ("menu_photo_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlet_submissions" ADD CONSTRAINT "outlet_submissions_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlet_submissions" ADD CONSTRAINT "outlet_submissions_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outlet_submissions_driver_index" ON "outlet_submissions" USING btree ("driver_id","submitted_at");--> statement-breakpoint
CREATE INDEX "outlet_submissions_status_index" ON "outlet_submissions" USING btree ("status","submitted_at");--> statement-breakpoint
ALTER TABLE "driver_balance_entries" ADD CONSTRAINT "driver_balance_type_valid" CHECK ("driver_balance_entries"."entry_type" in ('ORDER_COMMISSION', 'DAILY_DUES', 'DAILY_PENALTY', 'DAILY_BPJSTK', 'DAILY_REWARD', 'WEEKLY_ABSENCE_PENALTY', 'DEPOSIT', 'ADJUSTMENT', 'BALANCE_REFUND', 'COLLECTOR_FEE'));