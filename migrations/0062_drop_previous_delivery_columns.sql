-- Answers from the VPS-branch duplicate were already copied into platform_* by 0061; copy again for any row still unset, then drop.
UPDATE "driver_applications"
SET "platform_experience" = "previous_delivery_experience",
    "platform_name" = CASE WHEN "previous_delivery_experience" = 'YES' THEN "previous_delivery_name" END
WHERE "platform_experience" IS NULL AND "previous_delivery_experience" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "driver_applications" DROP COLUMN "previous_delivery_experience";--> statement-breakpoint
ALTER TABLE "driver_applications" DROP COLUMN "previous_delivery_name";