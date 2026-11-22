CREATE TABLE "outlet_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"outlet_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"actor_driver_id" uuid,
	"action" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outlet_changes_action_valid" CHECK ("outlet_changes"."action" in ('CREATED', 'UPDATED'))
);
--> statement-breakpoint
ALTER TABLE "outlets" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "outlets" ADD COLUMN "created_by_driver_id" uuid;--> statement-breakpoint
ALTER TABLE "outlet_changes" ADD CONSTRAINT "outlet_changes_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlet_changes" ADD CONSTRAINT "outlet_changes_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlet_changes" ADD CONSTRAINT "outlet_changes_actor_driver_id_drivers_id_fk" FOREIGN KEY ("actor_driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outlet_changes_outlet_index" ON "outlet_changes" USING btree ("outlet_id","created_at");--> statement-breakpoint
ALTER TABLE "outlets" ADD CONSTRAINT "outlets_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlets" ADD CONSTRAINT "outlets_created_by_driver_id_drivers_id_fk" FOREIGN KEY ("created_by_driver_id") REFERENCES "public"."drivers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Stamp outlets that drivers or admins already created, from the audit log.
UPDATE "outlets" o SET "created_by_user_id" = a."actor_id" FROM "audit_logs" a WHERE a."entity_type" = 'outlet' AND a."entity_id" = o."id" AND a."action" IN ('catalog.outlet.created_by_driver', 'catalog.outlet.created') AND a."actor_id" IN (SELECT "id" FROM "users") AND o."created_by_user_id" IS NULL;--> statement-breakpoint
UPDATE "outlets" o SET "created_by_driver_id" = d."id" FROM "drivers" d WHERE d."user_id" = o."created_by_user_id" AND o."created_by_driver_id" IS NULL;
