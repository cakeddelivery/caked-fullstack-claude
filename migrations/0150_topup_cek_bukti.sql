-- Nominal yang terbaca otomatis di bukti top-up (Cak Ed, 29 Des 2026). Hanya bahan pemeriksaan admin; tidak pernah menolak top-up.
ALTER TABLE "driver_deposits" ADD COLUMN "proof_amount" integer;--> statement-breakpoint
ALTER TABLE "driver_deposits" ADD COLUMN "proof_check" text;--> statement-breakpoint
ALTER TABLE "driver_deposits" ADD CONSTRAINT "driver_deposits_proof_check_valid" CHECK ("driver_deposits"."proof_check" is null or "driver_deposits"."proof_check" in ('MATCH', 'DIFFERENT', 'UNREAD'));
