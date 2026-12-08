-- Marketplace ongkir rute (Cak Ed, 8 Des 2026): saved customer addresses keep their map point.
ALTER TABLE "customer_addresses" ADD COLUMN "latitude" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD COLUMN "longitude" numeric(9, 6);
