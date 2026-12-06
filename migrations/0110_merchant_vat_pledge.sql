-- Janji tanpa markup + PPN per merchant (Cak Ed, 1 Des 2026).
ALTER TABLE "merchant_applications" ADD COLUMN IF NOT EXISTS "no_markup_accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD COLUMN IF NOT EXISTS "vat_registered" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "merchant_applications" ADD COLUMN IF NOT EXISTS "vat_proof_asset_id" uuid REFERENCES "file_assets"("id");--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN IF NOT EXISTS "vat_registered" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "merchants" ADD COLUMN IF NOT EXISTS "vat_proof_asset_id" uuid REFERENCES "file_assets"("id");
