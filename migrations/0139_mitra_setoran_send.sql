-- Cak Ed, 23 Des 2026. Persentase Setoran khusus driver mitra (Prodia mulai 10%, diubah Owner atau Finance), dan order Send tambahan
-- di luar perjanjian: order mitra tanpa tujuan master, memakai isian Send, ongkirnya ikut klaim bulanan.
ALTER TABLE "partners" ADD COLUMN "commission_percent" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "partners" ADD CONSTRAINT "partners_commission_valid" CHECK ("commission_percent" is null or ("commission_percent" >= 0 and "commission_percent" <= 100));--> statement-breakpoint
UPDATE "partners" SET "commission_percent" = 10 WHERE "code" = 'PRODIA';--> statement-breakpoint
ALTER TABLE "partner_orders" ALTER COLUMN "service_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "partner_orders" ADD COLUMN "send_details" jsonb;--> statement-breakpoint
ALTER TABLE "partner_orders" ADD CONSTRAINT "partner_orders_tujuan_or_send" CHECK ("service_id" is not null or "send_details" is not null);
