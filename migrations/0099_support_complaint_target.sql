ALTER TABLE "support_requests" ADD COLUMN "complaint_target" text;--> statement-breakpoint
ALTER TABLE "support_requests" ADD COLUMN "driver_fault" boolean;--> statement-breakpoint
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_target_valid" CHECK ("support_requests"."complaint_target" is null or "support_requests"."complaint_target" in ('DRIVER', 'ADMIN', 'COMPANY'));