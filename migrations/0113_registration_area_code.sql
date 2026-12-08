-- Link pendaftaran per Area (Cak Ed, 7 Des 2026): kode area dari link landing disimpan sebagai informasi sumber untuk Admin.
ALTER TABLE "driver_applications" ADD COLUMN IF NOT EXISTS "registration_area_code" text;--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD COLUMN IF NOT EXISTS "registration_area_code" text;
