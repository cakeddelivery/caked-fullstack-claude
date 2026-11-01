ALTER TABLE "service_units" DROP CONSTRAINT "service_units_family_valid";--> statement-breakpoint
-- Satuan are kept per service (Owner, 1 Nov 2026): Food & Shop and Bike & Car are split into their own groups, each copy keeping name, order and status.
INSERT INTO "service_units" ("service_family", "name", "name_normalized", "sort_order", "status", "created_at", "updated_at")
SELECT g.fam, u."name", u."name_normalized", u."sort_order", u."status", u."created_at", u."updated_at"
FROM "service_units" u
JOIN (VALUES ('MARKETPLACE', 'FOOD'), ('MARKETPLACE', 'SHOP'), ('RIDE', 'BIKE'), ('RIDE', 'CAR')) AS g(old_fam, fam) ON g.old_fam = u."service_family"
WHERE u."deleted_at" IS NULL;--> statement-breakpoint
DELETE FROM "service_units" WHERE "service_family" IN ('MARKETPLACE', 'RIDE');--> statement-breakpoint
ALTER TABLE "service_units" ADD CONSTRAINT "service_units_family_valid" CHECK ("service_units"."service_family" in ('FOOD', 'SHOP', 'DELIVERY', 'BIKE', 'CAR'));
