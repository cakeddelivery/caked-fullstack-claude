ALTER TABLE "drivers" DROP CONSTRAINT "drivers_status_valid";--> statement-breakpoint
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_status_valid" CHECK ("drivers"."status" in ('ACTIVE', 'TRAINING', 'INACTIVE', 'SUSPENDED', 'BLACKLISTED'));
