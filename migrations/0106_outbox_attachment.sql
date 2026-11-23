ALTER TABLE "notification_outbox" ADD COLUMN "attachment_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_attachment_asset_id_file_assets_id_fk" FOREIGN KEY ("attachment_asset_id") REFERENCES "public"."file_assets"("id") ON DELETE no action ON UPDATE no action;
