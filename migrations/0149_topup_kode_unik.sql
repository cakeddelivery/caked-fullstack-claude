-- Kode unik top-up driver (Cak Ed, 29 Des 2026): nominal bayar = nominal pilihan + kode 1-499, dan kode itu ikut jadi saldo.
-- "requested_amount" menyimpan nominal yang diminta, karena "amount" menjadi uang yang benar-benar masuk saat diverifikasi.
ALTER TABLE "driver_deposits" ADD COLUMN "requested_amount" integer;--> statement-breakpoint
ALTER TABLE "driver_deposits" ADD COLUMN "unique_code" integer;--> statement-breakpoint
ALTER TABLE "driver_deposits" ADD CONSTRAINT "driver_deposits_unique_code_valid" CHECK ("driver_deposits"."unique_code" is null or "driver_deposits"."unique_code" between 1 and 499);--> statement-breakpoint
CREATE TABLE "driver_topup_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"driver_id" uuid NOT NULL,
	"base_amount" integer NOT NULL,
	"unique_code" integer NOT NULL,
	"total_amount" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "driver_topup_codes_code_valid" CHECK ("driver_topup_codes"."unique_code" between 1 and 499 and "driver_topup_codes"."total_amount" = "driver_topup_codes"."base_amount" + "driver_topup_codes"."unique_code")
);
--> statement-breakpoint
ALTER TABLE "driver_topup_codes" ADD CONSTRAINT "driver_topup_codes_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "driver_topup_codes_driver_index" ON "driver_topup_codes" USING btree ("driver_id","base_amount");--> statement-breakpoint
CREATE INDEX "driver_topup_codes_open_total_index" ON "driver_topup_codes" USING btree ("total_amount") WHERE "driver_topup_codes"."used_at" is null;
