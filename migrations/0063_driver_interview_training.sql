ALTER TABLE "driver_applications" DROP CONSTRAINT "driver_applications_status_valid";--> statement-breakpoint
ALTER TABLE "drivers" DROP CONSTRAINT "drivers_status_valid";--> statement-breakpoint
DROP INDEX "driver_applications_pending_phone";--> statement-breakpoint
DROP INDEX "driver_applications_pending_nik";--> statement-breakpoint
ALTER TABLE "driver_applications" ADD COLUMN "interview_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD COLUMN "interview_location" text;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD COLUMN "interview_invited_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "driver_applications_pending_phone" ON "driver_applications" USING btree ("whatsapp_number") WHERE "driver_applications"."status" in ('PENDING', 'INTERVIEW');--> statement-breakpoint
CREATE UNIQUE INDEX "driver_applications_pending_nik" ON "driver_applications" USING btree ("nik") WHERE "driver_applications"."status" in ('PENDING', 'INTERVIEW');--> statement-breakpoint
ALTER TABLE "driver_applications" ADD CONSTRAINT "driver_applications_status_valid" CHECK ("driver_applications"."status" in ('PENDING', 'INTERVIEW', 'APPROVED', 'REJECTED'));--> statement-breakpoint
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_status_valid" CHECK ("drivers"."status" in ('ACTIVE', 'TRAINING', 'INACTIVE', 'SUSPENDED'));