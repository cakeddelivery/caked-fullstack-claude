CREATE TABLE "areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"parent_area_id" uuid,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "areas_code_unique" UNIQUE("code"),
	CONSTRAINT "areas_status_valid" CHECK ("areas"."status" in ('ACTIVE', 'INACTIVE'))
);
--> statement-breakpoint
CREATE TABLE "driver_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"whatsapp_number" text NOT NULL,
	"full_name" text NOT NULL,
	"email" text,
	"nik" text NOT NULL,
	"gender" text NOT NULL,
	"birth_date" text NOT NULL,
	"education" text,
	"address_text" text NOT NULL,
	"region_name" text NOT NULL,
	"vehicle_brand_model" text NOT NULL,
	"plate_number" text NOT NULL,
	"vehicle_year" integer,
	"sim_expires_on" text NOT NULL,
	"stnk_expires_on" text NOT NULL,
	"bank_name" text,
	"bank_account_number" text,
	"selfie_asset_id" uuid NOT NULL,
	"sim_asset_id" uuid NOT NULL,
	"stnk_asset_id" uuid NOT NULL,
	"vehicle_photo_asset_id" uuid NOT NULL,
	"ktp_asset_id" uuid,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"driver_id" uuid,
	CONSTRAINT "driver_applications_status_valid" CHECK ("driver_applications"."status" in ('PENDING', 'APPROVED', 'REJECTED'))
);
--> statement-breakpoint
CREATE TABLE "driver_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver_id" uuid NOT NULL,
	"doc_type" text NOT NULL,
	"file_asset_id" uuid NOT NULL,
	"expires_on" text,
	"verification_status" text DEFAULT 'VERIFIED' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "driver_documents_type_valid" CHECK ("driver_documents"."doc_type" in ('KTP', 'SIM', 'STNK', 'VEHICLE_PHOTO', 'SELFIE'))
);
--> statement-breakpoint
CREATE TABLE "driver_vehicles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver_id" uuid NOT NULL,
	"brand_model" text NOT NULL,
	"plate_number" text NOT NULL,
	"manufacture_year" integer,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "drivers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"driver_code" text NOT NULL,
	"area_id" uuid NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"verification_status" text DEFAULT 'VERIFIED' NOT NULL,
	"bid_status" text DEFAULT 'OFF_BID' NOT NULL,
	"current_operational_state" text,
	"current_active_order_count" integer DEFAULT 0 NOT NULL,
	"rating_summary" jsonb,
	"last_online_at" timestamp with time zone,
	"nik" text,
	"email" text,
	"gender" text,
	"birth_date" text,
	"education" text,
	"address_text" text,
	"region_name" text,
	"bpjstk_active" boolean DEFAULT false NOT NULL,
	"bank_name" text,
	"bank_account_number" text,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "drivers_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "drivers_driver_code_unique" UNIQUE("driver_code"),
	CONSTRAINT "drivers_status_valid" CHECK ("drivers"."status" in ('ACTIVE', 'INACTIVE', 'SUSPENDED')),
	CONSTRAINT "drivers_verification_valid" CHECK ("drivers"."verification_status" in ('PENDING', 'VERIFIED', 'REJECTED')),
	CONSTRAINT "drivers_bid_valid" CHECK ("drivers"."bid_status" in ('OFF_BID', 'ON_BID', 'BREAK')),
	CONSTRAINT "drivers_state_valid" CHECK ("drivers"."current_operational_state" is null or "drivers"."current_operational_state" in ('STAY', 'ON_PROGRESS', 'BREAK'))
);
--> statement-breakpoint
CREATE TABLE "file_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"storage_provider" text DEFAULT 'LOCAL' NOT NULL,
	"bucket" text DEFAULT 'local' NOT NULL,
	"object_key" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"checksum" text NOT NULL,
	"visibility" text DEFAULT 'PRIVATE' NOT NULL,
	"owner_type" text NOT NULL,
	"owner_id" uuid,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "file_assets_object_key_unique" UNIQUE("object_key"),
	CONSTRAINT "file_assets_visibility_valid" CHECK ("file_assets"."visibility" in ('PRIVATE', 'PUBLIC'))
);
--> statement-breakpoint
CREATE TABLE "idempotency_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_key" text NOT NULL,
	"path" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"fingerprint" text NOT NULL,
	"status" text DEFAULT 'IN_PROGRESS' NOT NULL,
	"response_status" integer,
	"response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "idempotency_status_valid" CHECK ("idempotency_records"."status" in ('IN_PROGRESS', 'COMPLETED'))
);
--> statement-breakpoint
ALTER TABLE "driver_applications" ADD CONSTRAINT "driver_applications_selfie_asset_id_file_assets_id_fk" FOREIGN KEY ("selfie_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD CONSTRAINT "driver_applications_sim_asset_id_file_assets_id_fk" FOREIGN KEY ("sim_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD CONSTRAINT "driver_applications_stnk_asset_id_file_assets_id_fk" FOREIGN KEY ("stnk_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD CONSTRAINT "driver_applications_vehicle_photo_asset_id_file_assets_id_fk" FOREIGN KEY ("vehicle_photo_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD CONSTRAINT "driver_applications_ktp_asset_id_file_assets_id_fk" FOREIGN KEY ("ktp_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD CONSTRAINT "driver_applications_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD CONSTRAINT "driver_applications_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_documents" ADD CONSTRAINT "driver_documents_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_documents" ADD CONSTRAINT "driver_documents_file_asset_id_file_assets_id_fk" FOREIGN KEY ("file_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "driver_vehicles" ADD CONSTRAINT "driver_vehicles_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_area_id_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."areas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_assets" ADD CONSTRAINT "file_assets_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "driver_applications_status_index" ON "driver_applications" USING btree ("status","submitted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "driver_applications_pending_phone" ON "driver_applications" USING btree ("whatsapp_number") WHERE "driver_applications"."status" = 'PENDING';--> statement-breakpoint
CREATE UNIQUE INDEX "driver_applications_pending_nik" ON "driver_applications" USING btree ("nik") WHERE "driver_applications"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "driver_documents_driver_index" ON "driver_documents" USING btree ("driver_id");--> statement-breakpoint
CREATE INDEX "driver_vehicles_driver_index" ON "driver_vehicles" USING btree ("driver_id");--> statement-breakpoint
CREATE INDEX "drivers_area_state_index" ON "drivers" USING btree ("area_id","current_operational_state","verification_status");--> statement-breakpoint
CREATE UNIQUE INDEX "drivers_nik_active_unique" ON "drivers" USING btree ("nik") WHERE "drivers"."deleted_at" is null and "drivers"."nik" is not null;--> statement-breakpoint
CREATE INDEX "file_assets_owner_index" ON "file_assets" USING btree ("owner_type","owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idempotency_actor_path_key" ON "idempotency_records" USING btree ("actor_key","path","idempotency_key");