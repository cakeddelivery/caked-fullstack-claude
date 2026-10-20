-- "Pernah gabung delivery lokal / ojek online?" was built twice in parallel: platform_* on main (0058_lying_wild_pack)
-- and previous_delivery_* on the VPS branch (0058_previous_delivery_experience). A database that ran one of them skips
-- the other, because drizzle only applies migrations newer than the last one it recorded. This brings every database to
-- the same columns and copies VPS-branch answers into platform_*, which is what the app reads.
ALTER TABLE "driver_applications" ADD COLUMN IF NOT EXISTS "platform_experience" text;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD COLUMN IF NOT EXISTS "platform_name" text;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD COLUMN IF NOT EXISTS "previous_delivery_experience" text;--> statement-breakpoint
ALTER TABLE "driver_applications" ADD COLUMN IF NOT EXISTS "previous_delivery_name" text;--> statement-breakpoint
UPDATE "driver_applications"
SET "platform_experience" = "previous_delivery_experience",
    "platform_name" = CASE WHEN "previous_delivery_experience" = 'YES' THEN "previous_delivery_name" END
WHERE "platform_experience" IS NULL AND "previous_delivery_experience" IS NOT NULL;
