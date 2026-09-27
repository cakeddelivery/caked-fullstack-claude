ALTER TABLE "merchant_branches" ADD COLUMN "opens_at" text;--> statement-breakpoint
ALTER TABLE "merchant_branches" ADD COLUMN "closes_at" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "merchant_branch_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "merchant_prep_status" text;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_merchant_branch_id_merchant_branches_id_fk" FOREIGN KEY ("merchant_branch_id") REFERENCES "public"."merchant_branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_merchant_branch_index" ON "orders" USING btree ("merchant_branch_id","created_at");--> statement-breakpoint
ALTER TABLE "merchant_branches" ADD CONSTRAINT "merchant_branches_hours_valid" CHECK (("merchant_branches"."opens_at" is null or "merchant_branches"."opens_at" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') and ("merchant_branches"."closes_at" is null or "merchant_branches"."closes_at" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_merchant_prep_status_valid" CHECK ("orders"."merchant_prep_status" is null or "orders"."merchant_prep_status" in ('NEW', 'PREPARING', 'READY'));