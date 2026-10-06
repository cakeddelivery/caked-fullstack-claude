ALTER TABLE "drivers" ADD COLUMN "username" text;
--> statement-breakpoint
CREATE UNIQUE INDEX "drivers_username_unique" ON "drivers" (lower("username")) WHERE "username" is not null;
